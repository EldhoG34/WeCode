import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  BrokerEventRecord,
  ChatMessage,
  EventTopic,
  InvitationRecord,
  NotificationRecord,
  ProjectNode,
  RoomRole,
  SupportedLanguage,
  UserPublic,
} from '../src/shared/types.ts';

export interface UserRecord extends UserPublic {
  passwordHash: string;
  passwordSalt: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  description: string;
  primaryLanguage: SupportedLanguage;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoomMemberRecord {
  userId: string;
  role: RoomRole;
  joinedAt: string;
}

export interface RoomRecord {
  id: string;
  code: string;
  name: string;
  description: string;
  projectId: string;
  ownerId: string;
  members: RoomMemberRecord[];
  isPublicLinkEnabled: boolean;
  defaultLinkRole: 'editor' | 'viewer';
  yjsStateBase64: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersistedDatabase {
  version: number;
  users: UserRecord[];
  projects: ProjectRecord[];
  nodes: ProjectNode[];
  rooms: RoomRecord[];
  invitations: InvitationRecord[];
  notifications: NotificationRecord[];
  messages: ChatMessage[];
  events: BrokerEventRecord[];
  topicOffsets: Record<EventTopic, number>;
}

const DATA_ROOT = path.resolve(process.cwd(), '.wecode-data');
const STORE_PATH = path.resolve(DATA_ROOT, 'store.json');

if (!STORE_PATH.startsWith(DATA_ROOT + path.sep)) {
  throw new Error('Resolved store path escapes data directory');
}

function createEmptyDb(): PersistedDatabase {
  return {
    version: 1,
    users: [],
    projects: [],
    nodes: [],
    rooms: [],
    invitations: [],
    notifications: [],
    messages: [],
    events: [],
    topicOffsets: {
      'room.invitations': 0,
      'project.updates': 0,
      'collaboration.activity': 0,
      'chat.mentions': 0,
      'execution.completed': 0,
      'system.events': 0,
    },
  };
}

function loadDatabase(): PersistedDatabase {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return createEmptyDb();
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
    const empty = createEmptyDb();
    return {
      version: 1,
      users: Array.isArray(parsed.users) ? parsed.users : [],
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
      rooms: Array.isArray(parsed.rooms) ? parsed.rooms : [],
      invitations: Array.isArray(parsed.invitations) ? parsed.invitations : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      topicOffsets: {
        ...empty.topicOffsets,
        ...(parsed.topicOffsets ?? {}),
      },
    };
  } catch (err) {
    console.error('[store] Failed to load persisted database, starting fresh:', err);
    return createEmptyDb();
  }
}

export const db: PersistedDatabase = loadDatabase();

let flushTimer: ReturnType<typeof setTimeout> | null = null;
let writing = false;
let dirtyAgain = false;

function writeAtomic(): void {
  if (writing) {
    dirtyAgain = true;
    return;
  }
  writing = true;
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    const tmpPath = path.resolve(DATA_ROOT, `store.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    if (!tmpPath.startsWith(DATA_ROOT + path.sep)) {
      throw new Error('Temporary store path escaped data directory');
    }
    const serialized = JSON.stringify(db);
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.error('[store] Failed to persist database:', err);
  } finally {
    writing = false;
    if (dirtyAgain) {
      dirtyAgain = false;
      scheduleFlush();
    }
  }
}

export function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    writeAtomic();
  }, 250);
}

export function flushNow(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  writeAtomic();
}

export function toPublicUser(user: UserRecord): UserPublic {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    avatarColor: user.avatarColor,
    bio: user.bio,
    createdAt: user.createdAt,
  };
}

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function makeRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

const AVATAR_COLORS = [
  '#3B82F6',
  '#0EA5E9',
  '#14B8A6',
  '#10B981',
  '#F59E0B',
  '#F97316',
  '#EC4899',
  '#6366F1',
];

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export function detectLanguage(fileName: string): SupportedLanguage {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.ts') || lower.endsWith('.tsx') || lower.endsWith('.mts')) return 'typescript';
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.cxx') || lower.endsWith('.hpp') || lower.endsWith('.h') || lower.endsWith('.c')) return 'cpp';
  if (lower.endsWith('.go')) return 'go';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css') || lower.endsWith('.scss')) return 'css';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  if (lower.endsWith('.sh') || lower.endsWith('.bash')) return 'shell';
  return 'plaintext';
}

export function getUserRoleInRoom(room: RoomRecord, userId: string): RoomRole | null {
  if (room.ownerId === userId) return 'owner';
  const member = room.members.find((m) => m.userId === userId);
  return member ? member.role : null;
}

export function userCanAccessProject(project: ProjectRecord, userId: string): { access: boolean; role: RoomRole | null } {
  if (project.ownerId === userId) {
    return { access: true, role: 'owner' };
  }
  const sharedRooms = db.rooms.filter((r) => r.projectId === project.id);
  for (const room of sharedRooms) {
    const role = getUserRoleInRoom(room, userId);
    if (role) {
      return { access: true, role };
    }
  }
  return { access: false, role: null };
}

export function roleRank(role: RoomRole): number {
  switch (role) {
    case 'owner': return 4;
    case 'admin': return 3;
    case 'editor': return 2;
    case 'viewer': return 1;
  }
}

export function canEditRole(role: RoomRole | null): boolean {
  return role === 'owner' || role === 'admin' || role === 'editor';
}

export function canManageRoomRole(role: RoomRole | null): boolean {
  return role === 'owner' || role === 'admin';
}
