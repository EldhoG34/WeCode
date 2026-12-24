import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import type {
  AiTaskMode,
  ChatMessage,
  EventTopic,
  InvitationRecord,
  ProjectDetail,
  ProjectNode,
  ProjectSummary,
  RoomDetail,
  RoomMember,
  RoomRole,
  RoomSummary,
  SupportedLanguage,
} from './src/shared/types.ts';
import {
  hashPassword,
  requireAuth,
  signToken,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import {
  attachWebSocketServer,
  broadcastChatMessage,
  broadcastRoomMembersChanged,
  getRoomActiveCount,
  persistRoomDocNow,
  syncNodeChangeToProjectRooms,
} from './server/collab.ts';
import { eventBus } from './server/eventBus.ts';
import { executeCode } from './server/executor.ts';
import { streamAiResponse } from './server/ai.ts';
import { buildStarterNodes } from './server/starterTemplates.ts';
import {
  canEditRole,
  canManageRoomRole,
  db,
  detectLanguage,
  flushNow,
  getUserRoleInRoom,
  makeId,
  makeRoomCode,
  pickAvatarColor,
  scheduleFlush,
  toPublicUser,
  userCanAccessProject,
  type ProjectRecord,
  type RoomRecord,
  type UserRecord,
} from './server/store.ts';

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

function normalizeUsername(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 28);
}

function buildProjectSummary(project: ProjectRecord, userId: string): ProjectSummary {
  const owner = db.users.find((u) => u.id === project.ownerId);
  const access = userCanAccessProject(project, userId);
  const fileCount = db.nodes.filter((n) => n.projectId === project.id && n.type === 'file').length;
  const roomCount = db.rooms.filter((r) => r.projectId === project.id).length;

  return {
    id: project.id,
    name: project.name,
    description: project.description,
    primaryLanguage: project.primaryLanguage,
    ownerId: project.ownerId,
    ownerName: owner?.displayName ?? 'Unknown',
    fileCount,
    roomCount,
    isOwner: project.ownerId === userId,
    role: access.role ?? 'viewer',
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

function buildRoomSummary(room: RoomRecord, userId: string): RoomSummary {
  const project = db.projects.find((p) => p.id === room.projectId);
  const owner = db.users.find((u) => u.id === room.ownerId);
  const myRole = getUserRoleInRoom(room, userId) ?? 'viewer';

  return {
    id: room.id,
    code: room.code,
    name: room.name,
    description: room.description,
    projectId: room.projectId,
    projectName: project?.name ?? 'Untitled Project',
    primaryLanguage: project?.primaryLanguage ?? 'typescript',
    ownerId: room.ownerId,
    ownerName: owner?.displayName ?? 'Unknown',
    memberCount: room.members.length,
    activeCount: getRoomActiveCount(room.id),
    myRole,
    isPublicLinkEnabled: room.isPublicLinkEnabled,
    defaultLinkRole: room.defaultLinkRole,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

function buildRoomDetail(room: RoomRecord, userId: string): RoomDetail {
  persistRoomDocNow(room.id);
  const summary = buildRoomSummary(room, userId);
  const members: RoomMember[] = room.members
    .map((m) => {
      const user = db.users.find((u) => u.id === m.userId);
      if (!user) return null;
      return {
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        email: user.email,
        avatarColor: user.avatarColor,
        role: m.role,
        joinedAt: m.joinedAt,
      };
    })
    .filter((m): m is RoomMember => m !== null);

  const nodes = db.nodes.filter((n) => n.projectId === room.projectId);
  return {
    ...summary,
    members,
    nodes,
  };
}

function createWelcomeWorkspace(user: UserRecord): { project: ProjectRecord; room: RoomRecord } {
  const now = new Date().toISOString();
  const project: ProjectRecord = {
    id: makeId('prj'),
    name: 'WeCode Starter',
    description: 'Real-time collaborative TypeScript, HTML preview, and JSON sandbox.',
    primaryLanguage: 'typescript',
    ownerId: user.id,
    createdAt: now,
    updatedAt: now,
  };
  db.projects.push(project);

  const starterNodes = buildStarterNodes(project.id, project.name, 'typescript', user.displayName);
  db.nodes.push(...starterNodes);

  let code = makeRoomCode();
  while (db.rooms.some((r) => r.code === code)) code = makeRoomCode();

  const room: RoomRecord = {
    id: makeId('rm'),
    code,
    name: 'Main Collaboration Room',
    description: 'Shared live coding room linked to WeCode Starter.',
    projectId: project.id,
    ownerId: user.id,
    members: [{ userId: user.id, role: 'owner', joinedAt: now }],
    isPublicLinkEnabled: true,
    defaultLinkRole: 'editor',
    yjsStateBase64: null,
    createdAt: now,
    updatedAt: now,
  };
  db.rooms.push(room);

  eventBus.publish({
    topic: 'project.updates',
    key: project.id,
    eventType: 'project.created',
    actorId: user.id,
    actorName: user.displayName,
    summary: `Created starter project "${project.name}" with ${starterNodes.filter((n) => n.type === 'file').length} files`,
    projectId: project.id,
    roomId: room.id,
    payload: { language: project.primaryLanguage },
  });

  eventBus.dispatchNotification({
    userId: user.id,
    topic: 'system.events',
    category: 'system',
    title: 'Welcome to WeCode',
    body: `Your starter workspace "${project.name}" and live room (${room.code}) are ready. Share the invite link to collaborate in real time.`,
    roomId: room.id,
    roomCode: room.code,
    projectId: project.id,
    actorName: 'WeCode',
    actorColor: '#3B82F6',
  });

  scheduleFlush();
  return { project, room };
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  // --- Health ---
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  // --- Auth Routes ---
  app.post('/api/auth/register', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';

    if (!email || !email.includes('@') || email.length > 160) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (displayName.length < 2 || displayName.length > 60) {
      res.status(400).json({ error: 'Display name must be between 2 and 60 characters.' });
      return;
    }
    if (db.users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
      return;
    }

    let username = normalizeUsername(rawUsername || email.split('@')[0]);
    if (username.length < 2) username = `dev${Math.floor(Math.random() * 9000 + 1000)}`;
    const baseUsername = username;
    let suffix = 1;
    while (db.users.some((u) => u.username === username)) {
      username = `${baseUsername.slice(0, 22)}${suffix}`;
      suffix += 1;
    }

    const { hash, salt } = hashPassword(password);
    const now = new Date().toISOString();
    const user: UserRecord = {
      id: makeId('usr'),
      username,
      displayName,
      email,
      avatarColor: pickAvatarColor(email),
      bio: '',
      createdAt: now,
      passwordHash: hash,
      passwordSalt: salt,
    };

    db.users.push(user);

    // Attach any pending invitations addressed to this email
    for (const inv of db.invitations) {
      if (inv.inviteeEmail.toLowerCase() === email && !inv.inviteeUserId) {
        inv.inviteeUserId = user.id;
        if (inv.status === 'pending') {
          eventBus.dispatchNotification({
            userId: user.id,
            topic: 'room.invitations',
            category: 'invitation',
            title: `Room invitation: ${inv.roomName}`,
            body: `${inv.inviterName} invited you to join "${inv.roomName}" as ${inv.role}.`,
            roomId: inv.roomId,
            roomCode: inv.roomCode,
            invitationId: inv.id,
            invitationStatus: 'pending',
            actorName: inv.inviterName,
          });
        }
      }
    }

    createWelcomeWorkspace(user);

    const token = signToken(user);
    res.status(201).json({ token, user: toPublicUser(user) });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = db.users.find((u) => u.email === email || u.username === email);
    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signToken(user);
    res.json({ token, user: toPublicUser(user) });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: toPublicUser(req.user!) });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : undefined;
    const bio = typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 280) : undefined;
    const avatarColor = typeof req.body?.avatarColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(req.body.avatarColor)
      ? req.body.avatarColor
      : undefined;

    if (displayName !== undefined) {
      if (displayName.length < 2 || displayName.length > 60) {
        res.status(400).json({ error: 'Display name must be between 2 and 60 characters.' });
        return;
      }
      user.displayName = displayName;
    }
    if (bio !== undefined) user.bio = bio;
    if (avatarColor !== undefined) user.avatarColor = avatarColor;

    scheduleFlush();
    res.json({ user: toPublicUser(user) });
  });

  app.get('/api/users/directory', requireAuth, (req: AuthedRequest, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const matches = db.users
      .filter((u) => {
        if (!q) return true;
        return (
          u.email.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.displayName.toLowerCase().includes(q)
        );
      })
      .slice(0, 20)
      .map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        email: u.email,
        avatarColor: u.avatarColor,
      }));
    res.json({ users: matches });
  });

  // --- Projects Routes ---
  app.get('/api/projects', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const projects = db.projects
      .filter((p) => userCanAccessProject(p, userId).access)
      .map((p) => buildProjectSummary(p, userId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ projects });
  });

  app.post('/api/projects', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 240) : '';
    const primaryLanguage = (typeof req.body?.primaryLanguage === 'string'
      ? req.body.primaryLanguage
      : 'typescript') as SupportedLanguage;

    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Project name must be between 2 and 80 characters.' });
      return;
    }

    const now = new Date().toISOString();
    const project: ProjectRecord = {
      id: makeId('prj'),
      name,
      description,
      primaryLanguage,
      ownerId: user.id,
      createdAt: now,
      updatedAt: now,
    };
    db.projects.push(project);

    const nodes = buildStarterNodes(project.id, project.name, primaryLanguage, user.displayName);
    db.nodes.push(...nodes);

    // Automatically create a default room when requested (default true)
    const createRoom = req.body?.createRoom !== false;
    let createdRoom: RoomSummary | null = null;
    if (createRoom) {
      let code = makeRoomCode();
      while (db.rooms.some((r) => r.code === code)) code = makeRoomCode();
      const room: RoomRecord = {
        id: makeId('rm'),
        code,
        name: `${project.name} Room`,
        description: `Collaborative editing room for ${project.name}.`,
        projectId: project.id,
        ownerId: user.id,
        members: [{ userId: user.id, role: 'owner', joinedAt: now }],
        isPublicLinkEnabled: true,
        defaultLinkRole: 'editor',
        yjsStateBase64: null,
        createdAt: now,
        updatedAt: now,
      };
      db.rooms.push(room);
      createdRoom = buildRoomSummary(room, user.id);
    }

    eventBus.publish({
      topic: 'project.updates',
      key: project.id,
      eventType: 'project.created',
      actorId: user.id,
      actorName: user.displayName,
      summary: `Created project "${project.name}" (${primaryLanguage})`,
      projectId: project.id,
      roomId: createdRoom?.id,
      payload: { primaryLanguage },
    });

    scheduleFlush();
    res.status(201).json({
      project: buildProjectSummary(project, user.id),
      room: createdRoom,
    });
  });

  app.get('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const project = db.projects.find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const access = userCanAccessProject(project, userId);
    if (!access.access) {
      res.status(403).json({ error: 'You do not have access to this project.' });
      return;
    }
    const detail: ProjectDetail = {
      ...buildProjectSummary(project, userId),
      nodes: db.nodes.filter((n) => n.projectId === project.id),
    };
    res.json({ project: detail });
  });

  app.patch('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const project = db.projects.find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (project.ownerId !== user.id) {
      res.status(403).json({ error: 'Only the project owner can edit project settings.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : undefined;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 240) : undefined;
    const primaryLanguage = typeof req.body?.primaryLanguage === 'string' ? (req.body.primaryLanguage as SupportedLanguage) : undefined;

    if (name !== undefined) {
      if (name.length < 2 || name.length > 80) {
        res.status(400).json({ error: 'Project name must be between 2 and 80 characters.' });
        return;
      }
      project.name = name;
    }
    if (description !== undefined) project.description = description;
    if (primaryLanguage !== undefined) project.primaryLanguage = primaryLanguage;
    project.updatedAt = new Date().toISOString();

    eventBus.publish({
      topic: 'project.updates',
      key: project.id,
      eventType: 'project.updated',
      actorId: user.id,
      actorName: user.displayName,
      summary: `Updated project "${project.name}"`,
      projectId: project.id,
    });

    scheduleFlush();
    res.json({ project: buildProjectSummary(project, user.id) });
  });

  app.delete('/api/projects/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const projectIdx = db.projects.findIndex((p) => p.id === req.params.id);
    if (projectIdx === -1) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const project = db.projects[projectIdx];
    if (project.ownerId !== user.id) {
      res.status(403).json({ error: 'Only the project owner can delete this project.' });
      return;
    }

    const roomIds = new Set(db.rooms.filter((r) => r.projectId === project.id).map((r) => r.id));
    db.projects.splice(projectIdx, 1);
    db.nodes = db.nodes.filter((n) => n.projectId !== project.id);
    db.rooms = db.rooms.filter((r) => r.projectId !== project.id);
    db.invitations = db.invitations.filter((inv) => !roomIds.has(inv.roomId));
    db.messages = db.messages.filter((m) => !roomIds.has(m.roomId));

    eventBus.publish({
      topic: 'project.updates',
      key: project.id,
      eventType: 'project.deleted',
      actorId: user.id,
      actorName: user.displayName,
      summary: `Deleted project "${project.name}"`,
      projectId: project.id,
    });

    scheduleFlush();
    res.json({ ok: true });
  });

  // --- Project File & Folder Nodes ---
  app.post('/api/projects/:id/nodes', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const project = db.projects.find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const access = userCanAccessProject(project, user.id);
    if (!access.access || !canEditRole(access.role)) {
      res.status(403).json({ error: 'Editor permission required to create files or folders.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const type = req.body?.type === 'folder' ? 'folder' : 'file';
    const parentId = typeof req.body?.parentId === 'string' && req.body.parentId ? req.body.parentId : null;
    const content = typeof req.body?.content === 'string' ? req.body.content : '';

    if (!name || name.length > 120 || /[\\/\0]/.test(name)) {
      res.status(400).json({ error: 'Please provide a valid file or folder name (without slashes).' });
      return;
    }
    if (parentId && !db.nodes.some((n) => n.id === parentId && n.projectId === project.id && n.type === 'folder')) {
      res.status(400).json({ error: 'Target parent folder not found.' });
      return;
    }
    if (db.nodes.some((n) => n.projectId === project.id && n.parentId === parentId && n.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ error: `An item named "${name}" already exists in this folder.` });
      return;
    }

    const now = new Date().toISOString();
    const node: ProjectNode = {
      id: makeId('node'),
      projectId: project.id,
      parentId,
      name,
      type,
      language: type === 'file' ? detectLanguage(name) : undefined,
      content: type === 'file' ? content : undefined,
      updatedAt: now,
      updatedBy: user.displayName,
    };

    db.nodes.push(node);
    project.updatedAt = now;
    syncNodeChangeToProjectRooms(project.id, 'create', node, user.displayName);

    eventBus.publish({
      topic: 'project.updates',
      key: project.id,
      eventType: type === 'folder' ? 'folder.created' : 'file.created',
      actorId: user.id,
      actorName: user.displayName,
      summary: `Created ${type} "${name}" in ${project.name}`,
      projectId: project.id,
    });

    scheduleFlush();
    res.status(201).json({ node });
  });

  app.patch('/api/projects/:id/nodes/:nodeId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const project = db.projects.find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const access = userCanAccessProject(project, user.id);
    if (!access.access || !canEditRole(access.role)) {
      res.status(403).json({ error: 'Editor permission required to modify files.' });
      return;
    }

    const node = db.nodes.find((n) => n.id === req.params.nodeId && n.projectId === project.id);
    if (!node) {
      res.status(404).json({ error: 'File or folder not found.' });
      return;
    }

    if (typeof req.body?.name === 'string') {
      const nextName = req.body.name.trim();
      if (!nextName || nextName.length > 120 || /[\\/\0]/.test(nextName)) {
        res.status(400).json({ error: 'Please provide a valid name.' });
        return;
      }
      if (db.nodes.some((n) => n.id !== node.id && n.projectId === project.id && n.parentId === node.parentId && n.name.toLowerCase() === nextName.toLowerCase())) {
        res.status(409).json({ error: `An item named "${nextName}" already exists here.` });
        return;
      }
      node.name = nextName;
      if (node.type === 'file') {
        node.language = detectLanguage(nextName);
      }
    }

    if (typeof req.body?.content === 'string' && node.type === 'file') {
      node.content = req.body.content;
    }

    if (typeof req.body?.language === 'string' && node.type === 'file') {
      node.language = req.body.language as SupportedLanguage;
    }

    node.updatedAt = new Date().toISOString();
    node.updatedBy = user.displayName;
    project.updatedAt = node.updatedAt;

    syncNodeChangeToProjectRooms(project.id, 'update', node, user.displayName);
    scheduleFlush();
    res.json({ node });
  });

  app.delete('/api/projects/:id/nodes/:nodeId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const project = db.projects.find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const access = userCanAccessProject(project, user.id);
    if (!access.access || !canEditRole(access.role)) {
      res.status(403).json({ error: 'Editor permission required to delete items.' });
      return;
    }

    const target = db.nodes.find((n) => n.id === req.params.nodeId && n.projectId === project.id);
    if (!target) {
      res.status(404).json({ error: 'Item not found.' });
      return;
    }

    const toDelete = new Set<string>([target.id]);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const n of db.nodes) {
        if (n.projectId === project.id && n.parentId && toDelete.has(n.parentId) && !toDelete.has(n.id)) {
          toDelete.add(n.id);
          expanded = true;
        }
      }
    }

    db.nodes = db.nodes.filter((n) => !toDelete.has(n.id));
    project.updatedAt = new Date().toISOString();

    for (const delId of toDelete) {
      syncNodeChangeToProjectRooms(project.id, 'delete', { id: delId }, user.displayName);
    }

    eventBus.publish({
      topic: 'project.updates',
      key: project.id,
      eventType: target.type === 'folder' ? 'folder.deleted' : 'file.deleted',
      actorId: user.id,
      actorName: user.displayName,
      summary: `Deleted ${target.type} "${target.name}" from ${project.name}`,
      projectId: project.id,
    });

    scheduleFlush();
    res.json({ ok: true, deletedIds: Array.from(toDelete) });
  });

  // --- Rooms Routes ---
  app.get('/api/rooms', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const rooms = db.rooms
      .filter((r) => getUserRoleInRoom(r, userId) !== null)
      .map((r) => buildRoomSummary(r, userId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ rooms });
  });

  app.post('/api/rooms', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 240) : '';
    const projectId = typeof req.body?.projectId === 'string' ? req.body.projectId : '';
    const isPublicLinkEnabled = req.body?.isPublicLinkEnabled !== false;
    const defaultLinkRole = req.body?.defaultLinkRole === 'viewer' ? 'viewer' : 'editor';

    const project = db.projects.find((p) => p.id === projectId);
    if (!project) {
      res.status(404).json({ error: 'Selected project not found.' });
      return;
    }
    if (project.ownerId !== user.id) {
      res.status(403).json({ error: 'Only the project owner can create new rooms for this project.' });
      return;
    }
    if (name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Room name must be between 2 and 80 characters.' });
      return;
    }

    let code = makeRoomCode();
    while (db.rooms.some((r) => r.code === code)) code = makeRoomCode();

    const now = new Date().toISOString();
    const room: RoomRecord = {
      id: makeId('rm'),
      code,
      name,
      description,
      projectId: project.id,
      ownerId: user.id,
      members: [{ userId: user.id, role: 'owner', joinedAt: now }],
      isPublicLinkEnabled,
      defaultLinkRole,
      yjsStateBase64: null,
      createdAt: now,
      updatedAt: now,
    };
    db.rooms.push(room);

    eventBus.publish({
      topic: 'collaboration.activity',
      key: room.id,
      eventType: 'room.created',
      actorId: user.id,
      actorName: user.displayName,
      summary: `Opened collaborative room "${room.name}" (${room.code}) for ${project.name}`,
      roomId: room.id,
      projectId: project.id,
    });

    scheduleFlush();
    res.status(201).json({ room: buildRoomDetail(room, user.id) });
  });

  app.post('/api/rooms/join-by-code', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rawCode = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
    const normalized = rawCode.replace(/[^A-Z0-9]/g, '');
    const formatted = normalized.length === 6 ? `${normalized.slice(0, 3)}-${normalized.slice(3)}` : rawCode;

    const room = db.rooms.find((r) => r.code.toUpperCase() === formatted || r.code.replace('-', '') === normalized);
    if (!room) {
      res.status(404).json({ error: 'No collaborative room found with that invitation code.' });
      return;
    }

    let role = getUserRoleInRoom(room, user.id);
    if (!role) {
      // Check if user has a pending invitation
      const pendingInv = db.invitations.find(
        (inv) => inv.roomId === room.id && (inv.inviteeUserId === user.id || inv.inviteeEmail.toLowerCase() === user.email.toLowerCase()) && inv.status === 'pending',
      );
      if (pendingInv) {
        pendingInv.status = 'accepted';
        pendingInv.inviteeUserId = user.id;
        pendingInv.respondedAt = new Date().toISOString();
        room.members.push({ userId: user.id, role: pendingInv.role, joinedAt: pendingInv.respondedAt });
        eventBus.syncInvitationStatus(pendingInv.id, 'accepted');
        role = pendingInv.role;
      } else if (room.isPublicLinkEnabled) {
        const joinedAt = new Date().toISOString();
        room.members.push({ userId: user.id, role: room.defaultLinkRole, joinedAt });
        role = room.defaultLinkRole;
      } else {
        res.status(403).json({ error: 'This room requires a direct invitation to join.' });
        return;
      }

      room.updatedAt = new Date().toISOString();
      broadcastRoomMembersChanged(room.id);

      eventBus.publish({
        topic: 'collaboration.activity',
        key: room.id,
        eventType: 'room.member_joined',
        actorId: user.id,
        actorName: user.displayName,
        summary: `${user.displayName} joined room "${room.name}" via invite link`,
        roomId: room.id,
        projectId: room.projectId,
      });

      if (room.ownerId !== user.id) {
        eventBus.dispatchNotification({
          userId: room.ownerId,
          topic: 'collaboration.activity',
          category: 'activity',
          title: `${user.displayName} joined ${room.name}`,
          body: `${user.displayName} (@${user.username}) entered the room as ${role}.`,
          roomId: room.id,
          roomCode: room.code,
          projectId: room.projectId,
          actorName: user.displayName,
          actorColor: user.avatarColor,
        });
      }
      scheduleFlush();
    }

    res.json({ room: buildRoomDetail(room, user.id) });
  });

  app.get('/api/rooms/:id', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const room = db.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (!getUserRoleInRoom(room, userId)) {
      res.status(403).json({ error: 'You are not a member of this room.' });
      return;
    }
    res.json({ room: buildRoomDetail(room, userId) });
  });

  app.patch('/api/rooms/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const room = db.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (!canManageRoomRole(getUserRoleInRoom(room, user.id))) {
      res.status(403).json({ error: 'Only room owners or admins can update room settings.' });
      return;
    }

    if (typeof req.body?.name === 'string' && req.body.name.trim().length >= 2) {
      room.name = req.body.name.trim().slice(0, 80);
    }
    if (typeof req.body?.description === 'string') {
      room.description = req.body.description.trim().slice(0, 240);
    }
    if (typeof req.body?.isPublicLinkEnabled === 'boolean') {
      room.isPublicLinkEnabled = req.body.isPublicLinkEnabled;
    }
    if (req.body?.defaultLinkRole === 'editor' || req.body?.defaultLinkRole === 'viewer') {
      room.defaultLinkRole = req.body.defaultLinkRole;
    }
    room.updatedAt = new Date().toISOString();
    scheduleFlush();
    res.json({ room: buildRoomDetail(room, user.id) });
  });

  app.delete('/api/rooms/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const idx = db.rooms.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    const room = db.rooms[idx];
    if (room.ownerId !== user.id) {
      res.status(403).json({ error: 'Only the room owner can delete this room.' });
      return;
    }
    db.rooms.splice(idx, 1);
    db.invitations = db.invitations.filter((inv) => inv.roomId !== room.id);
    db.messages = db.messages.filter((m) => m.roomId !== room.id);

    eventBus.publish({
      topic: 'collaboration.activity',
      key: room.id,
      eventType: 'room.deleted',
      actorId: user.id,
      actorName: user.displayName,
      summary: `Closed collaborative room "${room.name}"`,
      projectId: room.projectId,
    });

    scheduleFlush();
    res.json({ ok: true });
  });

  app.post('/api/rooms/:id/save', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const room = db.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (!canEditRole(getUserRoleInRoom(room, user.id))) {
      res.status(403).json({ error: 'Editor permission required to save state.' });
      return;
    }
    persistRoomDocNow(room.id);
    flushNow();
    eventBus.publish({
      topic: 'project.updates',
      key: room.projectId,
      eventType: 'room.snapshot_saved',
      actorId: user.id,
      actorName: user.displayName,
      summary: `Saved collaborative snapshot for "${room.name}"`,
      roomId: room.id,
      projectId: room.projectId,
    });
    res.json({ ok: true, savedAt: new Date().toISOString() });
  });

  app.post('/api/rooms/:id/invite', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const room = db.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (!canManageRoomRole(getUserRoleInRoom(room, user.id))) {
      res.status(403).json({ error: 'Only room owners or admins can invite collaborators.' });
      return;
    }

    const emailOrUser = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const role: 'admin' | 'editor' | 'viewer' =
      req.body?.role === 'admin' || req.body?.role === 'viewer' ? req.body.role : 'editor';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 200) : '';

    if (!emailOrUser) {
      res.status(400).json({ error: 'Please enter an email address or username.' });
      return;
    }

    const targetUser = db.users.find(
      (u) => u.email.toLowerCase() === emailOrUser || u.username.toLowerCase() === emailOrUser,
    );
    const inviteeEmail = targetUser?.email ?? emailOrUser;
    if (!targetUser && !inviteeEmail.includes('@')) {
      res.status(400).json({ error: 'User not found. Enter a registered username or a valid email address.' });
      return;
    }
    if (targetUser && room.members.some((m) => m.userId === targetUser.id)) {
      res.status(409).json({ error: `${targetUser.displayName} is already a member of this room.` });
      return;
    }

    const project = db.projects.find((p) => p.id === room.projectId);
    const existingPending = db.invitations.find(
      (inv) => inv.roomId === room.id && inv.inviteeEmail.toLowerCase() === inviteeEmail.toLowerCase() && inv.status === 'pending',
    );
    if (existingPending) {
      res.status(409).json({ error: 'A pending invitation has already been sent to this user.' });
      return;
    }

    const invitation: InvitationRecord = {
      id: makeId('inv'),
      roomId: room.id,
      roomCode: room.code,
      roomName: room.name,
      projectName: project?.name ?? 'Untitled Project',
      inviterId: user.id,
      inviterName: user.displayName,
      inviteeEmail,
      inviteeUserId: targetUser?.id ?? null,
      role,
      status: 'pending',
      message,
      createdAt: new Date().toISOString(),
      respondedAt: null,
    };
    db.invitations.unshift(invitation);

    eventBus.publish({
      topic: 'room.invitations',
      key: room.id,
      eventType: 'invitation.sent',
      actorId: user.id,
      actorName: user.displayName,
      summary: `Invited ${inviteeEmail} to "${room.name}" as ${role}`,
      roomId: room.id,
      projectId: room.projectId,
      payload: { role, inviteeEmail },
    });

    if (targetUser) {
      eventBus.dispatchNotification({
        userId: targetUser.id,
        topic: 'room.invitations',
        category: 'invitation',
        title: `Invitation to ${room.name}`,
        body: message
          ? `${user.displayName} invited you as ${role}: "${message}"`
          : `${user.displayName} invited you to collaborate on ${project?.name ?? 'a project'} as ${role}.`,
        roomId: room.id,
        roomCode: room.code,
        projectId: room.projectId,
        invitationId: invitation.id,
        invitationStatus: 'pending',
        actorName: user.displayName,
        actorColor: user.avatarColor,
      });
    }

    scheduleFlush();
    res.status(201).json({ invitation });
  });

  app.patch('/api/rooms/:id/members/:userId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const room = db.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (!canManageRoomRole(getUserRoleInRoom(room, user.id))) {
      res.status(403).json({ error: 'Only owners or admins can manage member roles.' });
      return;
    }
    const target = room.members.find((m) => m.userId === req.params.userId);
    if (!target) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    if (target.role === 'owner') {
      res.status(400).json({ error: 'The room owner role cannot be changed.' });
      return;
    }
    const nextRole = req.body?.role as RoomRole;
    if (nextRole !== 'admin' && nextRole !== 'editor' && nextRole !== 'viewer') {
      res.status(400).json({ error: 'Role must be admin, editor, or viewer.' });
      return;
    }
    target.role = nextRole;
    room.updatedAt = new Date().toISOString();
    broadcastRoomMembersChanged(room.id);

    eventBus.dispatchNotification({
      userId: target.userId,
      topic: 'collaboration.activity',
      category: 'activity',
      title: `Role updated in ${room.name}`,
      body: `${user.displayName} updated your access level to ${nextRole}.`,
      roomId: room.id,
      roomCode: room.code,
      projectId: room.projectId,
      actorName: user.displayName,
      actorColor: user.avatarColor,
    });

    scheduleFlush();
    res.json({ room: buildRoomDetail(room, user.id) });
  });

  app.delete('/api/rooms/:id/members/:userId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const room = db.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    const isSelf = req.params.userId === user.id;
    if (!isSelf && !canManageRoomRole(getUserRoleInRoom(room, user.id))) {
      res.status(403).json({ error: 'Insufficient permissions to remove this member.' });
      return;
    }
    if (req.params.userId === room.ownerId) {
      res.status(400).json({ error: 'The room owner cannot be removed.' });
      return;
    }
    room.members = room.members.filter((m) => m.userId !== req.params.userId);
    room.updatedAt = new Date().toISOString();
    broadcastRoomMembersChanged(room.id);
    scheduleFlush();
    res.json({ ok: true });
  });

  // --- Invitations Routes ---
  app.get('/api/invitations', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const incoming = db.invitations.filter(
      (inv) => inv.inviteeUserId === user.id || inv.inviteeEmail.toLowerCase() === user.email.toLowerCase(),
    );
    const sent = db.invitations.filter((inv) => inv.inviterId === user.id);
    res.json({ incoming, sent });
  });

  app.post('/api/invitations/:id/respond', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const inv = db.invitations.find((i) => i.id === req.params.id);
    if (!inv) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    if (inv.inviteeUserId !== user.id && inv.inviteeEmail.toLowerCase() !== user.email.toLowerCase()) {
      res.status(403).json({ error: 'You cannot respond to an invitation addressed to another user.' });
      return;
    }
    if (inv.status !== 'pending') {
      res.status(409).json({ error: `This invitation has already been ${inv.status}.` });
      return;
    }

    const action = req.body?.action === 'accept' ? 'accepted' : 'declined';
    inv.status = action;
    inv.inviteeUserId = user.id;
    inv.respondedAt = new Date().toISOString();
    eventBus.syncInvitationStatus(inv.id, action);

    const room = db.rooms.find((r) => r.id === inv.roomId);
    if (action === 'accepted' && room && !room.members.some((m) => m.userId === user.id)) {
      room.members.push({ userId: user.id, role: inv.role, joinedAt: inv.respondedAt });
      room.updatedAt = inv.respondedAt;
      broadcastRoomMembersChanged(room.id);
    }

    eventBus.publish({
      topic: 'room.invitations',
      key: inv.roomId,
      eventType: action === 'accepted' ? 'invitation.accepted' : 'invitation.declined',
      actorId: user.id,
      actorName: user.displayName,
      summary: `${user.displayName} ${action} invitation to "${inv.roomName}"`,
      roomId: inv.roomId,
    });

    eventBus.dispatchNotification({
      userId: inv.inviterId,
      topic: 'room.invitations',
      category: 'invitation',
      title: `Invitation ${action}`,
      body: `${user.displayName} ${action} your invitation to "${inv.roomName}".`,
      roomId: inv.roomId,
      roomCode: inv.roomCode,
      actorName: user.displayName,
      actorColor: user.avatarColor,
    });

    scheduleFlush();
    res.json({
      invitation: inv,
      room: action === 'accepted' && room ? buildRoomSummary(room, user.id) : null,
    });
  });

  // --- Notifications Routes ---
  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const notifications = db.notifications.filter((n) => n.userId === userId).slice(0, 100);
    const unreadCount = notifications.filter((n) => !n.read).length;
    res.json({ notifications, unreadCount });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    for (const n of db.notifications) {
      if (n.userId === userId) n.read = true;
    }
    scheduleFlush();
    res.json({ ok: true });
  });

  app.patch('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const notif = db.notifications.find((n) => n.id === req.params.id && n.userId === req.user!.id);
    if (!notif) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    notif.read = true;
    scheduleFlush();
    res.json({ notification: notif });
  });

  app.delete('/api/notifications/:id', requireAuth, (req: AuthedRequest, res) => {
    const idx = db.notifications.findIndex((n) => n.id === req.params.id && n.userId === req.user!.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    db.notifications.splice(idx, 1);
    scheduleFlush();
    res.json({ ok: true });
  });

  // --- Event Log (Kafka-style topic broker inspector) ---
  app.get('/api/events', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const topicFilter = typeof req.query.topic === 'string' && req.query.topic !== 'all'
      ? (req.query.topic as EventTopic)
      : null;

    const myProjectIds = new Set(db.projects.filter((p) => userCanAccessProject(p, userId).access).map((p) => p.id));
    const myRoomIds = new Set(db.rooms.filter((r) => getUserRoleInRoom(r, userId) !== null).map((r) => r.id));

    const events = db.events
      .filter((ev) => {
        const visible =
          ev.actorId === userId ||
          (ev.projectId && myProjectIds.has(ev.projectId)) ||
          (ev.roomId && myRoomIds.has(ev.roomId));
        if (!visible) return false;
        if (topicFilter && ev.topic !== topicFilter) return false;
        return true;
      })
      .slice(0, 100);

    res.json({ events, topicOffsets: db.topicOffsets });
  });

  // --- Room Chat Routes ---
  app.get('/api/rooms/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const room = db.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (!getUserRoleInRoom(room, req.user!.id)) {
      res.status(403).json({ error: 'You are not a member of this room.' });
      return;
    }
    const messages = db.messages.filter((m) => m.roomId === room.id).slice(-150);
    res.json({ messages });
  });

  app.post('/api/rooms/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const room = db.rooms.find((r) => r.id === req.params.id);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (!getUserRoleInRoom(room, user.id)) {
      res.status(403).json({ error: 'You are not a member of this room.' });
      return;
    }

    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 2000) : '';
    const snippetInput = req.body?.codeSnippet;
    const hasSnippet = snippetInput && typeof snippetInput.code === 'string' && snippetInput.code.trim().length > 0;
    if (!text && !hasSnippet) {
      res.status(400).json({ error: 'Message text or code snippet is required.' });
      return;
    }

    // Extract @mentions
    const uniqueMentionSet = new Set<string>();
    const mentionRegex = /@([a-zA-Z0-9_.-]+)/g;
    let mentionMatch: RegExpExecArray | null = null;
    while ((mentionMatch = mentionRegex.exec(text)) !== null) {
      if (mentionMatch[1]) uniqueMentionSet.add(mentionMatch[1].toLowerCase());
    }
    const uniqueMentions = Array.from(uniqueMentionSet);

    const message: ChatMessage = {
      id: makeId('msg'),
      roomId: room.id,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      text,
      codeSnippet: hasSnippet
        ? {
            fileName: typeof snippetInput.fileName === 'string' ? snippetInput.fileName.slice(0, 80) : 'snippet',
            language: (snippetInput.language as SupportedLanguage) || 'plaintext',
            code: String(snippetInput.code).slice(0, 6000),
          }
        : undefined,
      mentions: uniqueMentions,
      createdAt: new Date().toISOString(),
    };

    db.messages.push(message);
    if (db.messages.length > 2000) {
      db.messages.splice(0, db.messages.length - 2000);
    }

    broadcastChatMessage(room.id, message);

    if (uniqueMentions.length > 0) {
      for (const handle of uniqueMentions) {
        const mentionedUser = db.users.find((u) => u.username.toLowerCase() === handle);
        if (!mentionedUser || mentionedUser.id === user.id) continue;
        if (!room.members.some((m) => m.userId === mentionedUser.id)) continue;

        eventBus.publish({
          topic: 'chat.mentions',
          key: room.id,
          eventType: 'chat.mentioned',
          actorId: user.id,
          actorName: user.displayName,
          summary: `${user.displayName} mentioned @${mentionedUser.username} in "${room.name}"`,
          roomId: room.id,
          projectId: room.projectId,
        });

        eventBus.dispatchNotification({
          userId: mentionedUser.id,
          topic: 'chat.mentions',
          category: 'mention',
          title: `@${user.username} mentioned you in ${room.name}`,
          body: text.slice(0, 140),
          roomId: room.id,
          roomCode: room.code,
          projectId: room.projectId,
          actorName: user.displayName,
          actorColor: user.avatarColor,
        });
      }
    }

    scheduleFlush();
    res.status(201).json({ message });
  });

  // --- Isolated Code Execution Route ---
  app.post('/api/execute', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const language = (typeof req.body?.language === 'string' ? req.body.language : 'javascript') as SupportedLanguage;
    const roomId = typeof req.body?.roomId === 'string' ? req.body.roomId : undefined;
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : undefined;

    if (code.length > 100_000) {
      res.status(400).json({ error: 'Code exceeds maximum execution size (100KB).' });
      return;
    }

    const result = await executeCode(code, language);

    if (roomId) {
      const room = db.rooms.find((r) => r.id === roomId);
      if (room && getUserRoleInRoom(room, user.id)) {
        eventBus.publish({
          topic: 'execution.completed',
          key: room.id,
          eventType: result.ok ? 'execution.succeeded' : 'execution.failed',
          actorId: user.id,
          actorName: user.displayName,
          summary: `Ran ${fileName ?? language} (${result.mode}) — ${result.durationMs}ms`,
          roomId: room.id,
          projectId: room.projectId,
          payload: { exitCode: result.exitCode, durationMs: result.durationMs },
        });
      }
    }

    res.json({ result });
  });

  // --- AI Coding Assistant (Gemini Server-Side SSE) ---
  app.post('/api/ai/stream', requireAuth, async (req: AuthedRequest, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const mode = (['chat', 'generate', 'explain', 'debug', 'optimize'].includes(req.body?.mode)
      ? req.body.mode
      : 'chat') as AiTaskMode;

    if (!prompt) {
      res.status(400).json({ error: 'Please provide a prompt for the assistant.' });
      return;
    }

    await streamAiResponse(
      {
        mode,
        prompt: prompt.slice(0, 6000),
        fileName: typeof req.body?.fileName === 'string' ? req.body.fileName : undefined,
        language: typeof req.body?.language === 'string' ? req.body.language : undefined,
        code: typeof req.body?.code === 'string' ? req.body.code : undefined,
        selectedCode: typeof req.body?.selectedCode === 'string' ? req.body.selectedCode : undefined,
        lastError: typeof req.body?.lastError === 'string' ? req.body.lastError : undefined,
        history: Array.isArray(req.body?.history) ? req.body.history : undefined,
      },
      res,
    );
  });

  // --- Vite Dev / Production Static Serving ---
  const server = http.createServer(app);
  attachWebSocketServer(server);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  }

  const handleShutdown = () => {
    flushNow();
    process.exit(0);
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`WeCode server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start WeCode server:', err);
  process.exit(1);
});
