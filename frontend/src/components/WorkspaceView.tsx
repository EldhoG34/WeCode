import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import {
  ArrowLeft,
  Bell,
  Check,
  Copy,
  FileCode2,
  MessageSquare,
  Moon,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Play,
  Save,
  Sparkles,
  Square,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  abortActiveExecution,
  parseCommandArgs,
  runInBrowser,
  sendExecutionEof,
  sendExecutionInput,
  type WorkspaceSourceFile,
} from '../lib/browserRunner';
import { buildRoomInviteUrl, LANGUAGE_LABELS } from '../lib/format';
import type {
  ChatMessage,
  ExecutionResult,
  NotificationRecord,
  PresenceParticipant,
  ProjectNode,
  RoomDetail,
  SupportedLanguage,
  UserPublic,
} from '../shared/types';
import { AiAssistantPanel } from './AiAssistantPanel';
import { Avatar } from './Avatar';
import { BottomConsole, type PreviewConsoleEntry } from './BottomConsole';
import { ChatPanel } from './ChatPanel';
import { CodeEditorPane } from './CodeEditorPane';
import { FileExplorer } from './FileExplorer';
import { ParticipantsPanel } from './ParticipantsPanel';

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

interface WorkspaceViewProps {
  room: RoomDetail;
  currentUser: UserPublic;
  theme: 'dark' | 'light';
  fontSize: number;
  unreadNotifications: number;
  notifications: NotificationRecord[];
  wsSend: (payload: Record<string, unknown>) => boolean;
  wsSubscribe: (listener: (msg: Record<string, unknown>) => void) => () => void;
  wsConnected: boolean;
  onToggleTheme: () => void;
  onBackToDashboard: () => void;
  onOpenNotificationsView: () => void;
  onRefreshRoom: (roomId: string) => Promise<void>;
  onRespondInvitation: (invitationId: string, action: 'accept' | 'decline') => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onNotify: (title: string, body: string, category?: 'info' | 'success' | 'error') => void;
}

export function WorkspaceView({
  room,
  currentUser,
  theme,
  fontSize,
  unreadNotifications,
  notifications,
  wsSend,
  wsSubscribe,
  wsConnected,
  onToggleTheme,
  onBackToDashboard,
  onOpenNotificationsView,
  onRefreshRoom,
  onRespondInvitation,
  onMarkAllRead,
  onNotify,
}: WorkspaceViewProps) {
  const [nodes, setNodes] = useState<ProjectNode[]>(room.nodes);
  const [openFileIds, setOpenFileIds] = useState<string[]>(() => {
    const files = room.nodes.filter((n) => n.type === 'file');
    const preferred =
      files.find((f) => f.name.startsWith('index.') || f.name === 'Main.java' || f.name === 'main.py') ??
      files[0];
    return preferred ? [preferred.id] : [];
  });
  const [activeFileId, setActiveFileId] = useState<string | null>(() => {
    const files = room.nodes.filter((n) => n.type === 'file');
    const preferred =
      files.find((f) => f.name.startsWith('index.') || f.name === 'Main.java' || f.name === 'main.py') ??
      files[0];
    return preferred?.id ?? null;
  });

  const [showExplorer, setShowExplorer] = useState(true);
  const [showConsole, setShowConsole] = useState(true);
  const [showRightDock, setShowRightDock] = useState(true);
  const [rightTab, setRightTab] = useState<'assistant' | 'chat' | 'people'>('assistant');
  const [showNotifMenu, setShowNotifMenu] = useState(false);

  const [participants, setParticipants] = useState<PresenceParticipant[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);

  const [execResult, setExecResult] = useState<ExecutionResult | null>(null);
  const [running, setRunning] = useState(false);
  const [runningMessage, setRunningMessage] = useState('');
  const [liveStdout, setLiveStdout] = useState('');
  const [liveStderr, setLiveStderr] = useState('');
  const [waitingForInput, setWaitingForInput] = useState(false);
  const [inputPrompt, setInputPrompt] = useState('');
  const [stdinValue, setStdinValue] = useState('');
  const [argsValue, setArgsValue] = useState('');
  const [previewToken, setPreviewToken] = useState<string | undefined>(undefined);
  const [previewRunKey, setPreviewRunKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [selectedCode, setSelectedCode] = useState('');
  const [activeCode, setActiveCode] = useState('');
  const [pendingDebugPrompt, setPendingDebugPrompt] = useState<string | null>(null);

  const [yDoc, setYDoc] = useState<Y.Doc | null>(null);
  const [ySynced, setYSynced] = useState(false);
  const [yReadyVersion, setYReadyVersion] = useState(0);
  const yDocRef = useRef<Y.Doc | null>(null);
  const canEditRef = useRef(false);
  const showRightDockRef = useRef(showRightDock);
  const rightTabRef = useRef(rightTab);
  const hasPendingLocalUpdatesRef = useRef(false);
  const editorActionsRef = useRef<{
    replaceAll: (code: string) => void;
    insertAtCursor: (code: string) => void;
    revealLine: (line: number) => void;
    getSelection: () => string;
  } | null>(null);

  const cursorThrottleRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync nodes prop changes when room refreshes
  useEffect(() => {
    setNodes(room.nodes);
  }, [room.nodes]);

  const activeFile = useMemo(
    () => nodes.find((n) => n.id === activeFileId && n.type === 'file') ?? null,
    [nodes, activeFileId],
  );

  const canEdit = room.myRole === 'owner' || room.myRole === 'admin' || room.myRole === 'editor';
  const canManage = room.myRole === 'owner' || room.myRole === 'admin';

  useEffect(() => {
    canEditRef.current = canEdit;
  }, [canEdit]);

  useEffect(() => {
    showRightDockRef.current = showRightDock;
    rightTabRef.current = rightTab;
  }, [showRightDock, rightTab]);

  // Keep activeCode initialized when switching files
  useEffect(() => {
    if (!activeFile) {
      setActiveCode('');
      return;
    }
    const yText = yDoc?.getText(`file:${activeFile.id}`);
    setActiveCode(yText ? yText.toString() || activeFile.content || '' : activeFile.content || '');
  }, [activeFile?.id, activeFile?.content, yDoc]);

  // Create local Yjs Doc once per room (never destroy on WS reconnect) and wire WS sync
  useEffect(() => {
    const doc = new Y.Doc();
    yDocRef.current = doc;
    hasPendingLocalUpdatesRef.current = false;
    setYSynced(false);

    // Apply persisted snapshot immediately if present (idempotent when WS sends yjs:sync)
    if (room.yjsStateBase64) {
      try {
        Y.applyUpdate(doc, base64ToUint8(room.yjsStateBase64), 'server-sync');
        setYReadyVersion((v) => v + 1);
      } catch (err) {
        console.error('Failed to apply initial room Yjs state:', err);
      }
    }

    setYDoc(doc);

    const flushPendingState = () => {
      if (!hasPendingLocalUpdatesRef.current || !canEditRef.current) return;
      const sent = wsSend({
        type: 'yjs:update',
        roomId: room.id,
        update: uint8ToBase64(Y.encodeStateAsUpdate(doc)),
      });
      if (sent) {
        hasPendingLocalUpdatesRef.current = false;
      }
    };

    const handleLocalUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote' || origin === 'server-sync') return;
      if (!canEditRef.current) return;
      const sent = wsSend({
        type: 'yjs:update',
        roomId: room.id,
        update: uint8ToBase64(update),
      });
      if (!sent) {
        hasPendingLocalUpdatesRef.current = true;
      }
    };

    doc.on('update', handleLocalUpdate);

    // Join room if WS is already open & authenticated
    wsSend({ type: 'room:join', roomId: room.id });

    // Load initial chat history
    void apiFetch<{ messages: ChatMessage[] }>(`/api/rooms/${room.id}/messages`)
      .then((res) => setMessages(res.messages))
      .catch(() => {});

    const unsubscribe = wsSubscribe((msg) => {
      const type = msg.type;
      if (type === 'auth:ok') {
        wsSend({ type: 'room:join', roomId: room.id });
        return;
      }

      if (msg.roomId && msg.roomId !== room.id) return;

      if (type === 'yjs:sync') {
        if (typeof msg.state === 'string' && msg.state.length > 0) {
          try {
            Y.applyUpdate(doc, base64ToUint8(msg.state), 'server-sync');
          } catch (err) {
            console.error('Failed to apply initial Yjs snapshot:', err);
          }
        }
        setYReadyVersion((v) => v + 1);
        return;
      }

      if (type === 'yjs:update' && typeof msg.update === 'string') {
        try {
          Y.applyUpdate(doc, base64ToUint8(msg.update), 'remote');
        } catch (err) {
          console.error('Failed to apply remote Yjs update:', err);
        }
        return;
      }

      if (type === 'yjs:synced') {
        setYSynced(true);
        setYReadyVersion((v) => v + 1);
        flushPendingState();
        return;
      }

      if (type === 'presence:state' && Array.isArray(msg.participants)) {
        setParticipants(msg.participants as PresenceParticipant[]);
        // Backward compatibility: older backend may omit yjs:synced on empty rooms
        setYSynced(true);
        flushPendingState();
        return;
      }

      if (type === 'chat:message' && msg.message) {
        const incoming = msg.message as ChatMessage;
        setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
        if (!(showRightDockRef.current && rightTabRef.current === 'chat') && incoming.userId !== currentUser.id) {
          setUnreadChat((c) => c + 1);
        }
        return;
      }

      if (type === 'fs:change') {
        const action = msg.action as 'create' | 'update' | 'delete';
        const nodePayload = msg.node as ProjectNode | { id: string };
        if (action === 'create' && 'type' in nodePayload) {
          setNodes((prev) => (prev.some((n) => n.id === nodePayload.id) ? prev : [...prev, nodePayload]));
        } else if (action === 'update' && 'type' in nodePayload) {
          setNodes((prev) => prev.map((n) => (n.id === nodePayload.id ? { ...n, ...nodePayload } : n)));
        } else if (action === 'delete') {
          setNodes((prev) => prev.filter((n) => n.id !== nodePayload.id));
          setOpenFileIds((prev) => prev.filter((id) => id !== nodePayload.id));
          setActiveFileId((prev) => (prev === nodePayload.id ? null : prev));
        }
        return;
      }

      if (type === 'room:members') {
        void onRefreshRoom(room.id);
      }
    });

    return () => {
      unsubscribe();
      doc.off('update', handleLocalUpdate);
      abortActiveExecution();
      wsSend({ type: 'room:leave', roomId: room.id });
      doc.destroy();
      yDocRef.current = null;
      setYDoc(null);
      setYSynced(false);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id]);

  // Suppress unused warning while keeping prop signature consistent
  void wsConnected;

  // Reset unread chat count when opening chat tab
  useEffect(() => {
    if (showRightDock && rightTab === 'chat') {
      setUnreadChat(0);
    }
  }, [showRightDock, rightTab]);

  // Ensure active tab falls back if deleted
  useEffect(() => {
    if (activeFileId && nodes.some((n) => n.id === activeFileId)) return;
    const nextOpen = openFileIds.find((id) => nodes.some((n) => n.id === id && n.type === 'file'));
    if (nextOpen) {
      setActiveFileId(nextOpen);
    } else {
      const firstFile = nodes.find((n) => n.type === 'file');
      if (firstFile) {
        setActiveFileId(firstFile.id);
        setOpenFileIds((prev) => (prev.includes(firstFile.id) ? prev : [...prev, firstFile.id]));
      }
    }
  }, [nodes, activeFileId, openFileIds]);

  const sendCursorPresence = useCallback(
    (cursor: PresenceParticipant['cursor']) => {
      if (cursorThrottleRef.current) return;
      cursorThrottleRef.current = setTimeout(() => {
        cursorThrottleRef.current = null;
        wsSend({
          type: 'cursor:update',
          activeFileId: activeFile?.id ?? null,
          activeFileName: activeFile?.name ?? null,
          cursor,
        });
      }, 60);
    },
    [wsSend, activeFile?.id, activeFile?.name],
  );

  // Notify peers when switching active file
  useEffect(() => {
    wsSend({
      type: 'cursor:update',
      activeFileId: activeFile?.id ?? null,
      activeFileName: activeFile?.name ?? null,
      cursor: null,
    });
  }, [activeFile?.id, activeFile?.name, wsSend]);

  function openFile(node: ProjectNode) {
    if (node.type !== 'file') return;
    setOpenFileIds((prev) => (prev.includes(node.id) ? prev : [...prev, node.id]));
    setActiveFileId(node.id);
  }

  function closeTab(fileId: string) {
    setOpenFileIds((prev) => {
      const next = prev.filter((id) => id !== fileId);
      if (activeFileId === fileId) {
        setActiveFileId(next[next.length - 1] ?? null);
      }
      return next;
    });
  }

  async function handleCreateNode(parentId: string | null, type: 'file' | 'folder', name: string) {
    const res = await apiFetch<{ node: ProjectNode }>(`/api/projects/${room.projectId}/nodes`, {
      method: 'POST',
      body: JSON.stringify({ parentId, type, name, content: '' }),
    });
    setNodes((prev) => (prev.some((n) => n.id === res.node.id) ? prev : [...prev, res.node]));
    if (res.node.type === 'file') {
      openFile(res.node);
    }
  }

  async function handleRenameNode(nodeId: string, name: string) {
    const res = await apiFetch<{ node: ProjectNode }>(`/api/projects/${room.projectId}/nodes/${nodeId}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    });
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? res.node : n)));
  }

  async function handleDeleteNode(nodeId: string) {
    const res = await apiFetch<{ deletedIds: string[] }>(`/api/projects/${room.projectId}/nodes/${nodeId}`, {
      method: 'DELETE',
    });
    const removed = new Set(res.deletedIds);
    setNodes((prev) => prev.filter((n) => !removed.has(n.id)));
    setOpenFileIds((prev) => prev.filter((id) => !removed.has(id)));
    if (activeFileId && removed.has(activeFileId)) {
      setActiveFileId(null);
    }
  }

  function handleDownloadFile(node: ProjectNode) {
    const yText = yDocRef.current?.getText(`file:${node.id}`);
    const content = yText ? yText.toString() : node.content ?? '';
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = node.name;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleSaveSnapshot() {
    if (!canEdit || saving) return;
    setSaving(true);
    try {
      const doc = yDocRef.current;
      const yjsStateBase64 = doc ? uint8ToBase64(Y.encodeStateAsUpdate(doc)) : undefined;
      const files = nodes
        .filter((n) => n.type === 'file')
        .map((n) => ({
          id: n.id,
          content: doc ? doc.getText(`file:${n.id}`).toString() : (n.content ?? ''),
        }));
      await apiFetch(`/api/rooms/${room.id}/save`, {
        method: 'POST',
        body: JSON.stringify({ yjsStateBase64, files }),
      });
      onNotify('Saved', 'Project files and collaborative state persisted.', 'success');
    } catch (err) {
      onNotify('Save failed', err instanceof Error ? err.message : 'Unable to save state.', 'error');
    } finally {
      setSaving(false);
    }
  }

  function buildWorkspaceSourceFiles(): WorkspaceSourceFile[] {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const doc = yDocRef.current;
    return nodes
      .filter((n) => n.type === 'file')
      .map((n) => {
        const segments = [n.name];
        let parentId = n.parentId;
        const visited = new Set<string>([n.id]);
        while (parentId && !visited.has(parentId)) {
          visited.add(parentId);
          const parent = byId.get(parentId);
          if (!parent) break;
          segments.unshift(parent.name);
          parentId = parent.parentId;
        }
        const liveContent = doc ? doc.getText(`file:${n.id}`).toString() : '';
        return {
          path: segments.join('/'),
          name: n.name,
          content: liveContent || n.content || '',
        };
      });
  }

  function handleStopCode() {
    abortActiveExecution();
    setRunning(false);
    setRunningMessage('');
    setWaitingForInput(false);
    setInputPrompt('');
  }

  function handleSubmitRuntimeInput(line: string) {
    if (sendExecutionInput(line)) {
      setWaitingForInput(false);
      setInputPrompt('');
    }
  }

  function handleSendRuntimeEof() {
    if (sendExecutionEof()) {
      setWaitingForInput(false);
      setInputPrompt('');
    }
  }

  const handlePreviewConsole = useCallback((entry: PreviewConsoleEntry) => {
    setExecResult((prev) => {
      if (!prev || prev.mode !== 'preview') return prev;
      if (entry.level === 'clear') {
        return { ...prev, stdout: '', stderr: '' };
      }
      if (entry.level === 'error' || entry.level === 'warn') {
        const prefix = entry.level === 'warn' ? '[warn] ' : '';
        const nextErr = prev.stderr ? `${prev.stderr}\n${prefix}${entry.text}` : `${prefix}${entry.text}`;
        return { ...prev, ok: entry.level === 'warn' ? prev.ok : false, stderr: nextErr };
      }
      const nextOut = prev.stdout ? `${prev.stdout}\n${entry.text}` : entry.text;
      return { ...prev, stdout: nextOut };
    });
  }, []);

  async function handleRunCode() {
    if (!activeFile || running) return;
    setShowConsole(true);
    setRunning(true);
    setRunningMessage('Preparing sandbox...');
    setLiveStdout('');
    setLiveStderr('');
    setWaitingForInput(false);
    setInputPrompt('');
    const language = activeFile.language ?? 'plaintext';
    const doc = yDocRef.current;
    const yVal = doc ? doc.getText(`file:${activeFile.id}`).toString() : '';
    const code = yVal || activeCode;
    const parsedArgs = parseCommandArgs(argsValue);

    try {
      const browserOut = await runInBrowser({
        code,
        language,
        fileName: activeFile.name,
        stdin: stdinValue,
        args: parsedArgs,
        workspaceFiles: buildWorkspaceSourceFiles(),
        onStatus: (msg) => {
          setRunningMessage(msg);
          if (!msg.toLowerCase().includes('waiting for input')) {
            setWaitingForInput(false);
            setInputPrompt('');
          }
        },
        onOutput: (stream, text) => {
          if (stream === 'stdout') setLiveStdout(text);
          else setLiveStderr(text);
        },
        onWaitingForInput: (promptText) => {
          setWaitingForInput(true);
          setInputPrompt(promptText);
        },
      });

      if (browserOut) {
        setPreviewToken(browserOut.previewToken);
        setPreviewRunKey((k) => k + 1);
        setExecResult(browserOut.result);
        return;
      }

      setRunningMessage(`Running ${language} on backend runner...`);
      setPreviewToken(undefined);
      const res = await apiFetch<{ result: ExecutionResult }>('/api/execute', {
        method: 'POST',
        body: JSON.stringify({
          code,
          language,
          roomId: room.id,
          fileName: activeFile.name,
          stdin: stdinValue,
          args: parsedArgs,
        }),
      });
      setPreviewRunKey((k) => k + 1);
      setExecResult(res.result);
    } catch (err) {
      setPreviewToken(undefined);
      setExecResult({
        ok: false,
        mode: 'sandbox',
        language,
        stdout: '',
        stderr: err instanceof Error ? err.message : 'Execution request failed.',
        durationMs: 0,
        exitCode: 1,
        summary: 'Execution failed',
      });
    } finally {
      setRunning(false);
      setRunningMessage('');
      setWaitingForInput(false);
      setInputPrompt('');
    }
  }

  async function handleChangeLanguage(nextLang: SupportedLanguage) {
    if (!activeFile || !canEdit) return;
    const res = await apiFetch<{ node: ProjectNode }>(`/api/projects/${room.projectId}/nodes/${activeFile.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ language: nextLang }),
    });
    setNodes((prev) => prev.map((n) => (n.id === activeFile.id ? res.node : n)));
  }

  async function handleSendChat(payload: {
    text: string;
    codeSnippet?: { fileName: string; language: SupportedLanguage; code: string };
  }) {
    const res = await apiFetch<{ message: ChatMessage }>(`/api/rooms/${room.id}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
  }

  async function handleInvite(email: string, role: 'admin' | 'editor' | 'viewer', message: string) {
    await apiFetch(`/api/rooms/${room.id}/invite`, {
      method: 'POST',
      body: JSON.stringify({ email, role, message }),
    });
  }

  async function handleUpdateRole(userId: string, role: 'admin' | 'editor' | 'viewer') {
    await apiFetch(`/api/rooms/${room.id}/members/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
    await onRefreshRoom(room.id);
  }

  async function handleRemoveMember(userId: string) {
    await apiFetch(`/api/rooms/${room.id}/members/${userId}`, {
      method: 'DELETE',
    });
    await onRefreshRoom(room.id);
  }

  async function handleTogglePublicLink(enabled: boolean, defaultLinkRole: 'editor' | 'viewer') {
    await apiFetch(`/api/rooms/${room.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isPublicLinkEnabled: enabled, defaultLinkRole }),
    });
    await onRefreshRoom(room.id);
  }

  function copyInviteLink() {
    void navigator.clipboard.writeText(buildRoomInviteUrl(room.code));
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
    onNotify('Link copied', `Share invite code ${room.code} with collaborators.`, 'info');
  }

  const remoteParticipants = useMemo(
    () => participants.filter((p) => p.userId !== currentUser.id),
    [participants, currentUser.id],
  );

  const registerEditorActions = useCallback(
    (actions: {
      replaceAll: (code: string) => void;
      insertAtCursor: (code: string) => void;
      revealLine: (line: number) => void;
      getSelection: () => string;
    }) => {
      editorActionsRef.current = actions;
    },
    [],
  );

  const handleApplyCode = useCallback(
    (code: string) => {
      if (!canEdit || !activeFile) return;
      editorActionsRef.current?.replaceAll(code);
      onNotify('Applied to editor', `Updated ${activeFile.name}.`, 'success');
    },
    [canEdit, activeFile, onNotify],
  );

  const handleInsertCode = useCallback(
    (code: string) => {
      if (!canEdit || !activeFile) return;
      editorActionsRef.current?.insertAtCursor(code);
    },
    [canEdit, activeFile],
  );

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-slate-100 text-slate-900 dark:bg-[#0D1117] dark:text-[#E6EDF3]">
      {/* Single-Row Top Toolbar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-3 dark:border-[#1E2532] dark:bg-[#11161F]">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white shrink-0"
            title="Back to dashboard"
            aria-label="Back to dashboard"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          <div className="flex min-w-0 items-center gap-1.5 text-sm">
            <span className="hidden sm:inline truncate font-medium text-slate-500 dark:text-slate-400 max-w-[160px]">
              {room.projectName}
            </span>
            <span className="hidden sm:inline text-slate-300 dark:text-slate-600">/</span>
            <span className="truncate font-display font-semibold text-slate-900 dark:text-white max-w-[200px]">
              {room.name}
            </span>
          </div>

          <button
            type="button"
            onClick={copyInviteLink}
            className="hidden md:inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] tabular-nums text-slate-600 hover:bg-slate-100 dark:border-[#273041] dark:bg-[#151A23] dark:text-slate-300 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
            title="Copy shareable room invite link"
          >
            <span>{room.code}</span>
            {copiedCode ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3 text-slate-400" />}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Active Collaborators */}
          <div className="hidden lg:flex items-center -space-x-1.5 mr-1">
            {participants.slice(0, 4).map((p) => (
              <Avatar
                key={p.userId}
                name={p.displayName}
                color={p.avatarColor}
                size="xs"
                ring
                title={`${p.displayName}${p.activeFileName ? ` · ${p.activeFileName}` : ''}`}
              />
            ))}
            {participants.length > 4 && (
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-200 text-[10px] font-semibold text-slate-700 ring-2 ring-white dark:bg-[#232B3B] dark:text-slate-200 dark:ring-[#11161F]">
                +{participants.length - 4}
              </span>
            )}
          </div>

          {canEdit && (
            <button
              type="button"
              onClick={() => void handleSaveSnapshot()}
              disabled={saving}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-[#273041] dark:text-slate-200 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving' : 'Save'}
            </button>
          )}

          {running ? (
            <button
              type="button"
              onClick={handleStopCode}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleRunCode()}
              disabled={!activeFile}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Run
            </button>
          )}

          <div className="h-5 w-px bg-slate-200 dark:bg-[#1E2532] mx-0.5 hidden sm:block" />

          {/* Notification Bell */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowNotifMenu((v) => !v)}
              className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unreadNotifications > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-blue-600 px-1 font-mono text-[9px] font-semibold text-white tabular-nums">
                  {unreadNotifications > 9 ? '9+' : unreadNotifications}
                </span>
              )}
            </button>

            {showNotifMenu && (
              <div className="absolute right-0 top-10 z-50 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-[#2B3445] dark:bg-[#151A23]">
                <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-[#1E2532]">
                  <span className="text-xs font-semibold">Notifications</span>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => void onMarkAllRead()}
                      className="text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Mark read
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowNotifMenu(false);
                        onOpenNotificationsView();
                      }}
                      className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    >
                      View all
                    </button>
                  </div>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-[#1E2532]">
                  {notifications.length === 0 ? (
                    <p className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      No notifications yet.
                    </p>
                  ) : (
                    notifications.slice(0, 6).map((n) => (
                      <div key={n.id} className={`p-3 text-xs ${n.read ? 'opacity-70' : 'bg-blue-500/[0.04]'}`}>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{n.title}</p>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">{n.body}</p>
                        {n.invitationId && n.invitationStatus === 'pending' && (
                          <div className="mt-2 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void onRespondInvitation(n.invitationId!, 'accept')}
                              className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              onClick={() => void onRespondInvitation(n.invitationId!, 'decline')}
                              className="rounded border border-slate-200 px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-100 dark:border-[#273041] dark:text-slate-300"
                            >
                              Decline
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white"
            aria-label="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {/* Layout Toggles */}
          <button
            type="button"
            onClick={() => setShowExplorer((v) => !v)}
            className={`hidden md:inline-flex h-8 w-8 items-center justify-center rounded-lg ${
              showExplorer ? 'bg-slate-200/80 text-slate-900 dark:bg-white/10 dark:text-white' : 'text-slate-500 dark:text-slate-400'
            }`}
            title="Toggle explorer"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowConsole((v) => !v)}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg ${
              showConsole ? 'bg-slate-200/80 text-slate-900 dark:bg-white/10 dark:text-white' : 'text-slate-500 dark:text-slate-400'
            }`}
            title="Toggle output console"
          >
            <PanelBottom className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowRightDock((v) => !v)}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg ${
              showRightDock ? 'bg-slate-200/80 text-slate-900 dark:bg-white/10 dark:text-white' : 'text-slate-500 dark:text-slate-400'
            }`}
            title="Toggle collaboration dock"
          >
            <PanelRight className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Workbench Area */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Explorer */}
        {showExplorer && (
          <div className="w-[230px] shrink-0 border-r border-slate-200 dark:border-[#1E2532] hidden md:block">
            <FileExplorer
              projectName={room.projectName}
              nodes={nodes}
              activeFileId={activeFileId}
              canEdit={canEdit}
              onSelectFile={openFile}
              onCreateNode={handleCreateNode}
              onRenameNode={handleRenameNode}
              onDeleteNode={handleDeleteNode}
              onDownloadFile={handleDownloadFile}
            />
          </div>
        )}

        {/* Center Editor + Console */}
        <div className="flex flex-1 min-w-0 flex-col overflow-hidden bg-white dark:bg-[#0D1117]">
          {/* Open File Tabs */}
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50 dark:border-[#1E2532] dark:bg-[#11161F]">
            <div className="flex h-full items-center overflow-x-auto">
              {openFileIds.map((id) => {
                const file = nodes.find((n) => n.id === id && n.type === 'file');
                if (!file) return null;
                const isActive = file.id === activeFileId;
                return (
                  <div
                    key={file.id}
                    onClick={() => setActiveFileId(file.id)}
                    className={`group flex h-full items-center gap-2 border-r border-slate-200 px-3 text-xs cursor-pointer transition-colors whitespace-nowrap shrink-0 dark:border-[#1E2532] ${
                      isActive
                        ? 'bg-white text-slate-900 font-medium dark:bg-[#0D1117] dark:text-white'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <FileCode2 className={`h-3.5 w-3.5 ${isActive ? 'text-blue-500' : 'text-slate-400'}`} />
                    <span>{file.name}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(file.id);
                      }}
                      className="rounded p-0.5 text-slate-400 opacity-0 group-hover:opacity-100 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-white/10 dark:hover:text-white"
                      aria-label={`Close ${file.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            {activeFile && (
              <div className="flex items-center gap-2 px-3 shrink-0">
                <select
                  value={activeFile.language ?? 'plaintext'}
                  disabled={!canEdit}
                  onChange={(e) => void handleChangeLanguage(e.target.value as SupportedLanguage)}
                  aria-label="File language"
                  className="rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[11px] text-slate-500 hover:border-slate-200 hover:text-slate-800 focus:outline-none dark:text-slate-400 dark:hover:border-[#273041] dark:hover:text-slate-200"
                >
                  {(Object.keys(LANGUAGE_LABELS) as SupportedLanguage[]).map((lang) => (
                    <option key={lang} value={lang}>
                      {LANGUAGE_LABELS[lang]}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Monaco Editor */}
          <div className="flex-1 min-h-0">
            {activeFile ? (
              <CodeEditorPane
                fileId={activeFile.id}
                fileName={activeFile.name}
                language={activeFile.language ?? 'plaintext'}
                fallbackContent={activeFile.content ?? ''}
                yDoc={yDoc}
                ySynced={ySynced}
                yReadyVersion={yReadyVersion}
                readOnly={!canEdit}
                theme={theme}
                fontSize={fontSize}
                remoteParticipants={remoteParticipants}
                onCursorChange={sendCursorPresence}
                onContentChange={setActiveCode}
                onSelectionChange={setSelectedCode}
                onSaveShortcut={() => void handleSaveSnapshot()}
                onRegisterEditorActions={registerEditorActions}
              />
            ) : (
              <div className="flex h-full items-center justify-center p-8 text-center">
                <div>
                  <FileCode2 className="mx-auto h-8 w-8 text-slate-400 mb-2" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">No file open</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Select or create a file from the explorer to begin collaborating.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Execution Console */}
          {showConsole && (
            <div className="h-[240px] shrink-0">
              <BottomConsole
                result={execResult}
                running={running}
                runningMessage={runningMessage}
                liveStdout={liveStdout}
                liveStderr={liveStderr}
                waitingForInput={waitingForInput}
                inputPrompt={inputPrompt}
                stdinValue={stdinValue}
                argsValue={argsValue}
                onChangeStdin={setStdinValue}
                onChangeArgs={setArgsValue}
                onSubmitRuntimeInput={handleSubmitRuntimeInput}
                onSendRuntimeEof={handleSendRuntimeEof}
                previewToken={previewToken}
                previewRunKey={previewRunKey}
                onStop={handleStopCode}
                onPreviewConsole={handlePreviewConsole}
                onClear={() => {
                  setExecResult(null);
                  setLiveStdout('');
                  setLiveStderr('');
                }}
                onClose={() => setShowConsole(false)}
                onAskAiDebug={(errText) => {
                  setShowRightDock(true);
                  setRightTab('assistant');
                  setPendingDebugPrompt(errText);
                }}
                onJumpToLine={(line) => editorActionsRef.current?.revealLine(line)}
                markdownSource={activeFile?.language === 'markdown' ? activeCode : undefined}
              />
            </div>
          )}
        </div>

        {/* Right Dock: Assistant / Chat / People */}
        {showRightDock && (
          <aside className="flex w-[320px] xl:w-[360px] shrink-0 flex-col border-l border-slate-200 bg-white dark:border-[#1E2532] dark:bg-[#11161F]">
            <div className="grid h-10 shrink-0 grid-cols-3 border-b border-slate-200 dark:border-[#1E2532]">
              <button
                type="button"
                onClick={() => setRightTab('assistant')}
                className={`inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  rightTab === 'assistant'
                    ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Assistant
              </button>
              <button
                type="button"
                onClick={() => setRightTab('chat')}
                className={`relative inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  rightTab === 'chat'
                    ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>Chat</span>
                {unreadChat > 0 && (
                  <span className="font-mono text-[10px] tabular-nums text-blue-600 dark:text-blue-400">
                    {unreadChat}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setRightTab('people')}
                className={`inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  rightTab === 'people'
                    ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                <span>People</span>
                <span className="font-mono text-[10px] tabular-nums text-slate-400">
                  {participants.length || room.members.length}
                </span>
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-hidden">
              {rightTab === 'assistant' ? (
                <AiAssistantPanel
                  activeFileName={activeFile?.name ?? null}
                  activeLanguage={activeFile?.language ?? 'plaintext'}
                  activeCode={activeCode}
                  selectedCode={selectedCode}
                  lastError={execResult && !execResult.ok ? execResult.stderr : ''}
                  canEdit={canEdit}
                  pendingDebugPrompt={pendingDebugPrompt}
                  onConsumePendingDebugPrompt={() => setPendingDebugPrompt(null)}
                  onApplyCode={handleApplyCode}
                  onInsertCode={handleInsertCode}
                />
              ) : rightTab === 'chat' ? (
                <ChatPanel
                  messages={messages}
                  members={room.members}
                  currentUserId={currentUser.id}
                  activeFileName={activeFile?.name ?? null}
                  activeLanguage={activeFile?.language ?? 'plaintext'}
                  selectedCode={selectedCode}
                  onSendMessage={handleSendChat}
                  onInsertSnippet={handleInsertCode}
                  canEdit={canEdit}
                />
              ) : (
                <ParticipantsPanel
                  room={room}
                  participants={participants}
                  currentUserId={currentUser.id}
                  canManage={canManage}
                  onInvite={handleInvite}
                  onUpdateRole={handleUpdateRole}
                  onRemoveMember={handleRemoveMember}
                  onTogglePublicLink={handleTogglePublicLink}
                />
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
