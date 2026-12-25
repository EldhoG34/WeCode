export type RoomRole = 'owner' | 'admin' | 'editor' | 'viewer';

export type SupportedLanguage =
  | 'typescript'
  | 'javascript'
  | 'python'
  | 'java'
  | 'cpp'
  | 'go'
  | 'html'
  | 'css'
  | 'json'
  | 'markdown'
  | 'sql'
  | 'yaml'
  | 'shell'
  | 'plaintext';

export interface UserPublic {
  id: string;
  username: string;
  displayName: string;
  email: string;
  avatarColor: string;
  bio: string;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: UserPublic;
}

export interface ProjectNode {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
  type: 'file' | 'folder';
  language?: SupportedLanguage;
  content?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  primaryLanguage: SupportedLanguage;
  ownerId: string;
  ownerName: string;
  fileCount: number;
  roomCount: number;
  isOwner: boolean;
  role: RoomRole;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail extends ProjectSummary {
  nodes: ProjectNode[];
}

export interface RoomMember {
  userId: string;
  username: string;
  displayName: string;
  email: string;
  avatarColor: string;
  role: RoomRole;
  joinedAt: string;
}

export interface RoomSummary {
  id: string;
  code: string;
  name: string;
  description: string;
  projectId: string;
  projectName: string;
  primaryLanguage: SupportedLanguage;
  ownerId: string;
  ownerName: string;
  memberCount: number;
  activeCount: number;
  myRole: RoomRole;
  isPublicLinkEnabled: boolean;
  defaultLinkRole: 'editor' | 'viewer';
  createdAt: string;
  updatedAt: string;
}

export interface RoomDetail extends RoomSummary {
  members: RoomMember[];
  nodes: ProjectNode[];
  yjsStateBase64?: string | null;
}

export interface InvitationRecord {
  id: string;
  roomId: string;
  roomCode: string;
  roomName: string;
  projectName: string;
  inviterId: string;
  inviterName: string;
  inviteeEmail: string;
  inviteeUserId: string | null;
  role: 'admin' | 'editor' | 'viewer';
  status: 'pending' | 'accepted' | 'declined';
  message: string;
  createdAt: string;
  respondedAt: string | null;
}

export type EventTopic =
  | 'room.invitations'
  | 'project.updates'
  | 'collaboration.activity'
  | 'chat.mentions'
  | 'execution.completed'
  | 'system.events';

export interface BrokerEventRecord {
  id: string;
  topic: EventTopic;
  partition: number;
  offset: number;
  key: string;
  eventType: string;
  actorId: string | null;
  actorName: string;
  summary: string;
  roomId?: string;
  projectId?: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  topic: EventTopic;
  category: 'invitation' | 'mention' | 'activity' | 'execution' | 'system';
  title: string;
  body: string;
  read: boolean;
  roomId?: string;
  roomCode?: string;
  projectId?: string;
  invitationId?: string;
  invitationStatus?: 'pending' | 'accepted' | 'declined';
  actorName?: string;
  actorColor?: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  text: string;
  codeSnippet?: {
    fileName: string;
    language: SupportedLanguage;
    code: string;
  };
  mentions: string[];
  createdAt: string;
}

export interface PresenceParticipant {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  role: RoomRole;
  activeFileId: string | null;
  activeFileName: string | null;
  cursor: {
    lineNumber: number;
    column: number;
    selectionStartLineNumber?: number;
    selectionStartColumn?: number;
    selectionEndLineNumber?: number;
    selectionEndColumn?: number;
  } | null;
  lastActiveAt: number;
}

export interface ExecutionResult {
  ok: boolean;
  mode: 'sandbox' | 'preview' | 'validate' | 'static-check';
  language: SupportedLanguage;
  stdout: string;
  stderr: string;
  returnValue?: string;
  durationMs: number;
  exitCode: number;
  previewHtml?: string;
  diagnostics?: Array<{
    line?: number;
    severity: 'error' | 'warning' | 'info';
    message: string;
  }>;
  summary?: string;
}

export type AiTaskMode = 'chat' | 'generate' | 'explain' | 'debug' | 'optimize';

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  mode?: AiTaskMode;
  content: string;
  fileName?: string;
  createdAt: string;
  error?: boolean;
}
