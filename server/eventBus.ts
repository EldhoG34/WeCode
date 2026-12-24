import { EventEmitter } from 'node:events';
import type { BrokerEventRecord, EventTopic, NotificationRecord } from '../src/shared/types.ts';
import { db, makeId, scheduleFlush } from './store.ts';

const TOPIC_PARTITIONS = 3;
const MAX_EVENTS_RETAINED = 400;
const MAX_NOTIFICATIONS_PER_USER = 150;

function computePartition(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash % TOPIC_PARTITIONS;
}

export interface PublishEventInput {
  topic: EventTopic;
  key: string;
  eventType: string;
  actorId: string | null;
  actorName: string;
  summary: string;
  roomId?: string;
  projectId?: string;
  payload?: Record<string, unknown>;
}

export interface NotificationPushInput {
  userId: string;
  topic: EventTopic;
  category: NotificationRecord['category'];
  title: string;
  body: string;
  roomId?: string;
  roomCode?: string;
  projectId?: string;
  invitationId?: string;
  invitationStatus?: 'pending' | 'accepted' | 'declined';
  actorName?: string;
  actorColor?: string;
}

class WeCodeEventBroker extends EventEmitter {
  private notificationListeners = new Set<(notif: NotificationRecord) => void>();

  onNotification(listener: (notif: NotificationRecord) => void): () => void {
    this.notificationListeners.add(listener);
    return () => {
      this.notificationListeners.delete(listener);
    };
  }

  publish(input: PublishEventInput): BrokerEventRecord {
    const nextOffset = (db.topicOffsets[input.topic] ?? 0) + 1;
    db.topicOffsets[input.topic] = nextOffset;

    const event: BrokerEventRecord = {
      id: makeId('evt'),
      topic: input.topic,
      partition: computePartition(input.key),
      offset: nextOffset,
      key: input.key,
      eventType: input.eventType,
      actorId: input.actorId,
      actorName: input.actorName,
      summary: input.summary,
      roomId: input.roomId,
      projectId: input.projectId,
      payload: input.payload ?? {},
      createdAt: new Date().toISOString(),
    };

    db.events.unshift(event);
    if (db.events.length > MAX_EVENTS_RETAINED) {
      db.events.length = MAX_EVENTS_RETAINED;
    }

    scheduleFlush();
    this.emit('event', event);
    this.emit(input.topic, event);
    return event;
  }

  dispatchNotification(input: NotificationPushInput): NotificationRecord {
    const notification: NotificationRecord = {
      id: makeId('ntf'),
      userId: input.userId,
      topic: input.topic,
      category: input.category,
      title: input.title,
      body: input.body,
      read: false,
      roomId: input.roomId,
      roomCode: input.roomCode,
      projectId: input.projectId,
      invitationId: input.invitationId,
      invitationStatus: input.invitationStatus,
      actorName: input.actorName,
      actorColor: input.actorColor,
      createdAt: new Date().toISOString(),
    };

    db.notifications.unshift(notification);

    // Keep total notifications bounded per user
    const userCount = db.notifications.filter((n) => n.userId === input.userId).length;
    if (userCount > MAX_NOTIFICATIONS_PER_USER) {
      let seen = 0;
      db.notifications = db.notifications.filter((n) => {
        if (n.userId !== input.userId) return true;
        seen += 1;
        return seen <= MAX_NOTIFICATIONS_PER_USER;
      });
    }

    scheduleFlush();

    for (const listener of this.notificationListeners) {
      try {
        listener(notification);
      } catch (err) {
        console.error('[eventBus] Notification listener error:', err);
      }
    }

    return notification;
  }

  syncInvitationStatus(invitationId: string, status: 'accepted' | 'declined'): void {
    let changed = false;
    for (const n of db.notifications) {
      if (n.invitationId === invitationId) {
        n.invitationStatus = status;
        n.read = true;
        changed = true;
      }
    }
    if (changed) {
      scheduleFlush();
    }
  }
}

export const eventBus = new WeCodeEventBroker();
