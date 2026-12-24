import type http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import type {
  ChatMessage,
  NotificationRecord,
  PresenceParticipant,
  ProjectNode,
  RoomRole,
} from '../src/shared/types.ts';
import { resolveUserFromToken } from './auth.ts';
import { eventBus } from './eventBus.ts';
import {
  canEditRole,
  db,
  getUserRoleInRoom,
  scheduleFlush,
  type RoomRecord,
  type UserRecord,
} from './store.ts';

interface ClientMeta {
  ws: WebSocket;
  user: UserRecord | null;
  roomId: string | null;
  role: RoomRole | null;
  activeFileId: string | null;
  activeFileName: string | null;
  cursor: PresenceParticipant['cursor'];
  lastActiveAt: number;
}

interface ActiveRoomRuntime {
  doc: Y.Doc;
  clients: Set<ClientMeta>;
  persistTimer: ReturnType<typeof setTimeout> | null;
}

const roomRuntimes = new Map<string, ActiveRoomRuntime>();
const userSockets = new Map<string, Set<ClientMeta>>();

function getOrCreateRoomRuntime(room: RoomRecord): ActiveRoomRuntime {
  let runtime = roomRuntimes.get(room.id);
  if (runtime) return runtime;

  const doc = new Y.Doc();
  if (room.yjsStateBase64) {
    try {
      const bytes = Buffer.from(room.yjsStateBase64, 'base64');
      Y.applyUpdate(doc, new Uint8Array(bytes));
    } catch (err) {
      console.error(`[collab] Failed to restore Yjs state for room ${room.id}:`, err);
    }
  }

  // Ensure every file in the project has a corresponding Y.Text seeded if empty and not yet initialized
  const projectFiles = db.nodes.filter((n) => n.projectId === room.projectId && n.type === 'file');
  const initializedMap = doc.getMap<boolean>('meta:initialized');
  doc.transact(() => {
    for (const file of projectFiles) {
      if (!initializedMap.get(file.id)) {
        const yText = doc.getText(`file:${file.id}`);
        if (yText.length === 0 && (file.content ?? '').length > 0) {
          yText.insert(0, file.content ?? '');
        }
        initializedMap.set(file.id, true);
      }
    }
  }, 'server-seed');

  runtime = {
    doc,
    clients: new Set<ClientMeta>(),
    persistTimer: null,
  };
  roomRuntimes.set(room.id, runtime);
  return runtime;
}

function scheduleRoomPersist(roomId: string): void {
  const runtime = roomRuntimes.get(roomId);
  if (!runtime) return;
  if (runtime.persistTimer) return;

  runtime.persistTimer = setTimeout(() => {
    runtime.persistTimer = null;
    persistRoomDocNow(roomId);
  }, 500);
}

export function persistRoomDocNow(roomId: string): void {
  const runtime = roomRuntimes.get(roomId);
  const room = db.rooms.find((r) => r.id === roomId);
  if (!runtime || !room) return;

  try {
    const encoded = Y.encodeStateAsUpdate(runtime.doc);
    room.yjsStateBase64 = Buffer.from(encoded).toString('base64');
    room.updatedAt = new Date().toISOString();

    // Sync Y.Text contents back into project nodes so REST saves/downloads stay consistent
    const now = new Date().toISOString();
    const files = db.nodes.filter((n) => n.projectId === room.projectId && n.type === 'file');
    for (const file of files) {
      const yText = runtime.doc.getText(`file:${file.id}`);
      const nextContent = yText.toString();
      if (file.content !== nextContent) {
        file.content = nextContent;
        file.updatedAt = now;
      }
    }
    scheduleFlush();
  } catch (err) {
    console.error(`[collab] Failed to persist room ${roomId} Yjs state:`, err);
  }
}

export function getRoomActiveCount(roomId: string): number {
  const runtime = roomRuntimes.get(roomId);
  if (!runtime) return 0;
  const uniqueUsers = new Set<string>();
  for (const client of runtime.clients) {
    if (client.user) uniqueUsers.add(client.user.id);
  }
  return uniqueUsers.size;
}

export function getRoomPresenceList(roomId: string): PresenceParticipant[] {
  const runtime = roomRuntimes.get(roomId);
  if (!runtime) return [];
  const byUser = new Map<string, PresenceParticipant>();
  for (const client of runtime.clients) {
    if (!client.user || !client.role) continue;
    const prev = byUser.get(client.user.id);
    if (!prev || client.lastActiveAt >= prev.lastActiveAt) {
      byUser.set(client.user.id, {
        userId: client.user.id,
        username: client.user.username,
        displayName: client.user.displayName,
        avatarColor: client.user.avatarColor,
        role: client.role,
        activeFileId: client.activeFileId,
        activeFileName: client.activeFileName,
        cursor: client.cursor,
        lastActiveAt: client.lastActiveAt,
      });
    }
  }
  return Array.from(byUser.values());
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToRoom(roomId: string, payload: Record<string, unknown>, exclude?: ClientMeta): void {
  const runtime = roomRuntimes.get(roomId);
  if (!runtime) return;
  const serialized = JSON.stringify(payload);
  for (const client of runtime.clients) {
    if (exclude && client === exclude) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

function sendToUser(userId: string, payload: Record<string, unknown>): void {
  const sockets = userSockets.get(userId);
  if (!sockets) return;
  const serialized = JSON.stringify(payload);
  for (const client of sockets) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

export function syncNodeChangeToProjectRooms(
  projectId: string,
  action: 'create' | 'update' | 'delete',
  node: ProjectNode | { id: string },
  actorName: string,
): void {
  const matchingRooms = db.rooms.filter((r) => r.projectId === projectId);
  for (const room of matchingRooms) {
    const runtime = roomRuntimes.get(room.id);
    if (runtime) {
      if (action === 'create' && 'type' in node && node.type === 'file') {
        const initMap = runtime.doc.getMap<boolean>('meta:initialized');
        const yText = runtime.doc.getText(`file:${node.id}`);
        let updateToSend: Uint8Array | null = null;
        const onUpdate = (u: Uint8Array, origin: unknown) => {
          if (origin === 'server-node-create') updateToSend = u;
        };
        runtime.doc.on('update', onUpdate);
        runtime.doc.transact(() => {
          if (!initMap.get(node.id)) {
            if (yText.length === 0 && (node.content ?? '').length > 0) {
              yText.insert(0, node.content ?? '');
            }
            initMap.set(node.id, true);
          }
        }, 'server-node-create');
        runtime.doc.off('update', onUpdate);
        if (updateToSend) {
          broadcastToRoom(room.id, {
            type: 'yjs:update',
            roomId: room.id,
            update: Buffer.from(updateToSend).toString('base64'),
          });
        }
        scheduleRoomPersist(room.id);
      } else if (action === 'update' && 'type' in node && node.type === 'file' && typeof node.content === 'string') {
        const yText = runtime.doc.getText(`file:${node.id}`);
        const current = yText.toString();
        if (current !== node.content) {
          let updateToSend: Uint8Array | null = null;
          const onUpdate = (u: Uint8Array, origin: unknown) => {
            if (origin === 'server-node-overwrite') updateToSend = u;
          };
          runtime.doc.on('update', onUpdate);
          runtime.doc.transact(() => {
            yText.delete(0, yText.length);
            if (node.content!.length > 0) yText.insert(0, node.content!);
          }, 'server-node-overwrite');
          runtime.doc.off('update', onUpdate);
          if (updateToSend) {
            broadcastToRoom(room.id, {
              type: 'yjs:update',
              roomId: room.id,
              update: Buffer.from(updateToSend).toString('base64'),
            });
          }
          scheduleRoomPersist(room.id);
        }
      }
      broadcastToRoom(room.id, {
        type: 'fs:change',
        roomId: room.id,
        action,
        node,
        actorName,
      });
    }
  }
}

export function broadcastChatMessage(roomId: string, message: ChatMessage): void {
  broadcastToRoom(roomId, {
    type: 'chat:message',
    roomId,
    message,
  });
}

export function broadcastRoomMembersChanged(roomId: string): void {
  const room = db.rooms.find((r) => r.id === roomId);
  if (!room) return;
  broadcastToRoom(roomId, {
    type: 'room:members',
    roomId,
  });
}

export function broadcastRoomPresence(roomId: string): void {
  broadcastToRoom(roomId, {
    type: 'presence:state',
    roomId,
    participants: getRoomPresenceList(roomId),
  });
}

export function getRoomFileContentsSnapshot(roomId: string): Map<string, string> {
  const result = new Map<string, string>();
  const room = db.rooms.find((r) => r.id === roomId);
  if (!room) return result;
  const runtime = roomRuntimes.get(roomId);
  const files = db.nodes.filter((n) => n.projectId === room.projectId && n.type === 'file');
  for (const f of files) {
    if (runtime) {
      result.set(f.id, runtime.doc.getText(`file:${f.id}`).toString());
    } else {
      result.set(f.id, f.content ?? '');
    }
  }
  return result;
}

function leaveCurrentRoom(meta: ClientMeta): void {
  if (!meta.roomId) return;
  const prevRoomId = meta.roomId;
  const runtime = roomRuntimes.get(prevRoomId);
  if (runtime) {
    runtime.clients.delete(meta);
    if (runtime.clients.size === 0) {
      persistRoomDocNow(prevRoomId);
    }
  }
  meta.roomId = null;
  meta.role = null;
  meta.activeFileId = null;
  meta.activeFileName = null;
  meta.cursor = null;
  broadcastRoomPresence(prevRoomId);
}

export function attachWebSocketServer(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Push real-time event-bus notifications directly to connected users
  eventBus.onNotification((notification: NotificationRecord) => {
    sendToUser(notification.userId, {
      type: 'notification:new',
      notification,
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    const meta: ClientMeta = {
      ws,
      user: null,
      roomId: null,
      role: null,
      activeFileId: null,
      activeFileName: null,
      cursor: null,
      lastActiveAt: Date.now(),
    };

    const heartbeat = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }, 25000);

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid JSON message' });
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'auth') {
        const token = typeof msg.token === 'string' ? msg.token : '';
        const user = resolveUserFromToken(token);
        if (!user) {
          sendJson(ws, { type: 'auth:error', message: 'Invalid or expired token' });
          return;
        }
        // Detach from any previous user bucket
        if (meta.user) {
          userSockets.get(meta.user.id)?.delete(meta);
        }
        meta.user = user;
        let bucket = userSockets.get(user.id);
        if (!bucket) {
          bucket = new Set<ClientMeta>();
          userSockets.set(user.id, bucket);
        }
        bucket.add(meta);
        sendJson(ws, { type: 'auth:ok', userId: user.id });
        return;
      }

      if (!meta.user) {
        sendJson(ws, { type: 'error', message: 'Authenticate before sending room messages' });
        return;
      }

      if (type === 'room:join') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId : '';
        const room = db.rooms.find((r) => r.id === roomId);
        if (!room) {
          sendJson(ws, { type: 'error', message: 'Room not found' });
          return;
        }
        const role = getUserRoleInRoom(room, meta.user.id);
        if (!role) {
          sendJson(ws, { type: 'error', message: 'You do not have access to this room' });
          return;
        }

        if (meta.roomId && meta.roomId !== room.id) {
          leaveCurrentRoom(meta);
        }

        const runtime = getOrCreateRoomRuntime(room);
        meta.roomId = room.id;
        meta.role = role;
        meta.lastActiveAt = Date.now();
        runtime.clients.add(meta);

        // Send initial Yjs document snapshot
        const fullState = Y.encodeStateAsUpdate(runtime.doc);
        sendJson(ws, {
          type: 'yjs:sync',
          roomId: room.id,
          state: Buffer.from(fullState).toString('base64'),
          role,
        });

        // Notify everyone about updated presence
        broadcastRoomPresence(room.id);
        return;
      }

      if (type === 'room:leave') {
        leaveCurrentRoom(meta);
        return;
      }

      if (type === 'yjs:update') {
        if (!meta.roomId || !meta.role) return;
        const room = db.rooms.find((r) => r.id === meta.roomId);
        if (!room) return;
        const liveRole = getUserRoleInRoom(room, meta.user.id);
        meta.role = liveRole;
        if (!canEditRole(liveRole)) {
          sendJson(ws, { type: 'error', message: 'View-only access: edits are not allowed in this room' });
          return;
        }
        const updateBase64 = typeof msg.update === 'string' ? msg.update : '';
        if (!updateBase64 || updateBase64.length > 2_000_000) return;

        const runtime = roomRuntimes.get(meta.roomId);
        if (!runtime) return;

        try {
          const bytes = Buffer.from(updateBase64, 'base64');
          Y.applyUpdate(runtime.doc, new Uint8Array(bytes), meta.user.id);
          meta.lastActiveAt = Date.now();
          broadcastToRoom(
            meta.roomId,
            {
              type: 'yjs:update',
              roomId: meta.roomId,
              update: updateBase64,
              senderId: meta.user.id,
            },
            meta,
          );
          scheduleRoomPersist(meta.roomId);
        } catch (err) {
          console.error('[collab] Failed to apply Yjs update:', err);
        }
        return;
      }

      if (type === 'cursor:update') {
        if (!meta.roomId) return;
        meta.activeFileId = typeof msg.activeFileId === 'string' ? msg.activeFileId : null;
        meta.activeFileName = typeof msg.activeFileName === 'string' ? msg.activeFileName : null;
        meta.lastActiveAt = Date.now();

        if (msg.cursor && typeof msg.cursor === 'object') {
          const c = msg.cursor as Record<string, unknown>;
          meta.cursor = {
            lineNumber: Number(c.lineNumber) || 1,
            column: Number(c.column) || 1,
            selectionStartLineNumber: c.selectionStartLineNumber ? Number(c.selectionStartLineNumber) : undefined,
            selectionStartColumn: c.selectionStartColumn ? Number(c.selectionStartColumn) : undefined,
            selectionEndLineNumber: c.selectionEndLineNumber ? Number(c.selectionEndLineNumber) : undefined,
            selectionEndColumn: c.selectionEndColumn ? Number(c.selectionEndColumn) : undefined,
          };
        } else {
          meta.cursor = null;
        }

        broadcastToRoom(
          meta.roomId,
          {
            type: 'presence:state',
            roomId: meta.roomId,
            participants: getRoomPresenceList(meta.roomId),
          },
          meta,
        );
        return;
      }

      if (type === 'ping') {
        sendJson(ws, { type: 'pong', ts: Date.now() });
      }
    });

    ws.on('close', () => {
      clearInterval(heartbeat);
      leaveCurrentRoom(meta);
      if (meta.user) {
        const bucket = userSockets.get(meta.user.id);
        if (bucket) {
          bucket.delete(meta);
          if (bucket.size === 0) userSockets.delete(meta.user.id);
        }
      }
    });

    ws.on('error', () => {
      clearInterval(heartbeat);
      leaveCurrentRoom(meta);
    });
  });

  return wss;
}
