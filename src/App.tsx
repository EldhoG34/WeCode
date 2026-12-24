import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, setAuthToken } from './lib/api';
import type {
  AuthResponse,
  BrokerEventRecord,
  EventTopic,
  InvitationRecord,
  NotificationRecord,
  ProjectSummary,
  RoomDetail,
  RoomSummary,
  SupportedLanguage,
  UserPublic,
} from './shared/types';
import { AuthScreen } from './components/AuthScreen';
import { DashboardShell, type DashboardTab } from './components/DashboardShell';
import { ToastStack, type ToastItem } from './components/ToastStack';
import { WorkspaceView } from './components/WorkspaceView';

const DEFAULT_OFFSETS: Record<EventTopic, number> = {
  'room.invitations': 0,
  'project.updates': 0,
  'collaboration.activity': 0,
  'chat.mentions': 0,
  'execution.completed': 0,
  'system.events': 0,
};

function readInitialTheme(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem('wecode_theme');
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function readInitialFontSize(): number {
  try {
    const saved = Number(localStorage.getItem('wecode_font_size'));
    if (saved >= 11 && saved <= 22) return saved;
  } catch {
    // ignore
  }
  return 13;
}

function readInviteCodeFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('room');
    return code ? code.trim().toUpperCase() : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(readInitialTheme);
  const [fontSize, setFontSize] = useState<number>(readInitialFontSize);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [pendingRoomCode, setPendingRoomCode] = useState<string | null>(readInviteCodeFromUrl);

  const [dashboardTab, setDashboardTab] = useState<DashboardTab>('projects');
  const [activeRoom, setActiveRoom] = useState<RoomDetail | null>(null);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [incomingInvitations, setIncomingInvitations] = useState<InvitationRecord[]>([]);
  const [events, setEvents] = useState<BrokerEventRecord[]>([]);
  const [topicOffsets, setTopicOffsets] = useState<Record<EventTopic, number>>(DEFAULT_OFFSETS);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [wsConnected, setWsConnected] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const wsListenersRef = useRef<Set<(msg: Record<string, unknown>) => void>>(new Set());
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync Tailwind .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('wecode_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem('wecode_font_size', String(fontSize));
    } catch {
      // ignore
    }
  }, [fontSize]);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [{ ...toast, id }, ...prev].slice(0, 4));
    if (!toast.invitationId) {
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5000);
    }
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (title: string, body: string, category: 'info' | 'success' | 'error' = 'info') => {
      pushToast({ title, body, category });
    },
    [pushToast],
  );

  const refreshAll = useCallback(async () => {
    const [pRes, rRes, nRes, iRes, eRes] = await Promise.all([
      apiFetch<{ projects: ProjectSummary[] }>('/api/projects'),
      apiFetch<{ rooms: RoomSummary[] }>('/api/rooms'),
      apiFetch<{ notifications: NotificationRecord[]; unreadCount: number }>('/api/notifications'),
      apiFetch<{ incoming: InvitationRecord[] }>('/api/invitations'),
      apiFetch<{ events: BrokerEventRecord[]; topicOffsets: Record<EventTopic, number> }>('/api/events'),
    ]);
    setProjects(pRes.projects);
    setRooms(rRes.rooms);
    setNotifications(nRes.notifications);
    setUnreadCount(nRes.unreadCount);
    setIncomingInvitations(iRes.incoming);
    setEvents(eRes.events);
    setTopicOffsets(eRes.topicOffsets);
  }, []);

  const refreshRoom = useCallback(async (roomId: string) => {
    const res = await apiFetch<{ room: RoomDetail }>(`/api/rooms/${roomId}`);
    setActiveRoom(res.room);
  }, []);

  // WebSocket lifecycle with auto-reconnect and JWT auth handshake
  const wsSend = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  }, []);

  const wsSubscribe = useCallback((listener: (msg: Record<string, unknown>) => void) => {
    wsListenersRef.current.add(listener);
    return () => {
      wsListenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!token || !user) return;
    let cancelled = false;

    const connect = () => {
      if (cancelled) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        socket.send(JSON.stringify({ type: 'auth', token }));
      };

      socket.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === 'auth:ok') {
          setWsConnected(true);
        }

        if (msg.type === 'notification:new' && msg.notification) {
          const notif = msg.notification as NotificationRecord;
          setNotifications((prev) => (prev.some((n) => n.id === notif.id) ? prev : [notif, ...prev]));
          setUnreadCount((c) => c + 1);
          pushToast({
            title: notif.title,
            body: notif.body,
            category: notif.category,
            invitationId: notif.invitationStatus === 'pending' ? notif.invitationId : undefined,
            roomId: notif.roomId,
            roomCode: notif.roomCode,
          });
          if (notif.category === 'invitation') {
            void apiFetch<{ incoming: InvitationRecord[] }>('/api/invitations')
              .then((r) => setIncomingInvitations(r.incoming))
              .catch(() => {});
          }
        }

        for (const listener of wsListenersRef.current) {
          listener(msg);
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        if (!cancelled) {
          reconnectTimerRef.current = setTimeout(connect, 2000);
        }
      };

      socket.onerror = () => {
        socket.close();
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
    };
  }, [token, user, pushToast]);

  const handleOpenRoom = useCallback(
    async (roomId: string) => {
      try {
        const res = await apiFetch<{ room: RoomDetail }>(`/api/rooms/${roomId}`);
        setActiveRoom(res.room);
      } catch (err) {
        notify('Unable to open room', err instanceof Error ? err.message : 'Access denied.', 'error');
      }
    },
    [notify],
  );

  const handleJoinByCode = useCallback(
    async (code: string) => {
      const res = await apiFetch<{ room: RoomDetail }>('/api/rooms/join-by-code', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      setActiveRoom(res.room);
      setPendingRoomCode(null);
      window.history.replaceState({}, '', window.location.pathname);
      void refreshAll();
    },
    [refreshAll],
  );

  const handleAuthenticated = useCallback(
    async (auth: AuthResponse) => {
      setAuthToken(auth.token);
      setToken(auth.token);
      setUser(auth.user);

      try {
        await refreshAll();
        if (pendingRoomCode) {
          await handleJoinByCode(pendingRoomCode);
        }
      } catch (err) {
        notify('Workspace notice', err instanceof Error ? err.message : 'Unable to load workspace.', 'error');
      }
    },
    [pendingRoomCode, refreshAll, handleJoinByCode, notify],
  );

  function handleLogout() {
    setAuthToken(null);
    setToken(null);
    setUser(null);
    setActiveRoom(null);
    setProjects([]);
    setRooms([]);
    setNotifications([]);
    setUnreadCount(0);
    setIncomingInvitations([]);
    setEvents([]);
  }

  async function handleCreateProject(input: {
    name: string;
    description: string;
    primaryLanguage: SupportedLanguage;
  }) {
    const res = await apiFetch<{ project: ProjectSummary; room: RoomSummary | null }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ ...input, createRoom: true }),
    });
    await refreshAll();
    if (res.room) {
      await handleOpenRoom(res.room.id);
    }
    notify('Project created', `"${res.project.name}" is ready for collaboration.`, 'success');
  }

  async function handleUpdateProject(
    id: string,
    input: { name: string; description: string; primaryLanguage: SupportedLanguage },
  ) {
    await apiFetch(`/api/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    await refreshAll();
    notify('Project updated', `Saved changes to "${input.name}".`, 'success');
  }

  async function handleDeleteProject(id: string) {
    await apiFetch(`/api/projects/${id}`, { method: 'DELETE' });
    await refreshAll();
    notify('Project deleted', 'Project and its linked rooms were removed.', 'info');
  }

  async function handleCreateRoom(input: {
    name: string;
    description: string;
    projectId: string;
    isPublicLinkEnabled: boolean;
    defaultLinkRole: 'editor' | 'viewer';
  }) {
    const res = await apiFetch<{ room: RoomDetail }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    await refreshAll();
    setActiveRoom(res.room);
  }

  async function handleDeleteRoom(id: string) {
    await apiFetch(`/api/rooms/${id}`, { method: 'DELETE' });
    await refreshAll();
    notify('Room removed', 'Collaborative room was closed.', 'info');
  }

  async function handleOpenProjectRoom(projectId: string) {
    const existing = rooms.find((r) => r.projectId === projectId);
    if (existing) {
      await handleOpenRoom(existing.id);
      return;
    }
    const project = projects.find((p) => p.id === projectId);
    if (project && project.isOwner) {
      await handleCreateRoom({
        name: `${project.name} Room`,
        description: `Collaborative room for ${project.name}`,
        projectId: project.id,
        isPublicLinkEnabled: true,
        defaultLinkRole: 'editor',
      });
    } else {
      notify('No room available', 'Ask the project owner to share a room invite.', 'info');
    }
  }

  async function handleRespondInvitation(invitationId: string, action: 'accept' | 'decline', toastId?: string) {
    try {
      const res = await apiFetch<{ room: RoomSummary | null }>(`/api/invitations/${invitationId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      if (toastId) dismissToast(toastId);
      await refreshAll();
      if (action === 'accept' && res.room) {
        notify('Invitation accepted', `Opening "${res.room.name}".`, 'success');
        await handleOpenRoom(res.room.id);
      } else {
        notify('Invitation declined', 'The sender has been notified.', 'info');
      }
    } catch (err) {
      notify('Could not respond', err instanceof Error ? err.message : 'Invitation expired.', 'error');
    }
  }

  async function handleMarkRead(id: string) {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
  }

  async function handleMarkAllRead() {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadCount(0);
  }

  async function handleDeleteNotification(id: string) {
    await apiFetch(`/api/notifications/${id}`, { method: 'DELETE' });
    setNotifications((prev) => {
      const target = prev.find((n) => n.id === id);
      if (target && !target.read) setUnreadCount((c) => Math.max(0, c - 1));
      return prev.filter((n) => n.id !== id);
    });
  }

  async function handleUpdateProfile(input: { displayName: string; bio: string; avatarColor: string }) {
    const res = await apiFetch<{ user: UserPublic }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    setUser(res.user);
  }

  // Refresh dashboard data when returning from workspace or switching to events/notifications
  useEffect(() => {
    if (!user || activeRoom) return;
    void refreshAll().catch(() => {});
  }, [user, activeRoom, dashboardTab, refreshAll]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  return (
    <>
      {!user ? (
        <AuthScreen
          onAuthenticated={(auth) => void handleAuthenticated(auth)}
          pendingRoomCode={pendingRoomCode}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      ) : activeRoom ? (
        <WorkspaceView
          room={activeRoom}
          currentUser={user}
          theme={theme}
          fontSize={fontSize}
          unreadNotifications={unreadCount}
          notifications={notifications}
          wsSend={wsSend}
          wsSubscribe={wsSubscribe}
          wsConnected={wsConnected}
          onToggleTheme={toggleTheme}
          onBackToDashboard={() => setActiveRoom(null)}
          onOpenNotificationsView={() => {
            setActiveRoom(null);
            setDashboardTab('notifications');
          }}
          onRefreshRoom={refreshRoom}
          onRespondInvitation={(invId, action) => handleRespondInvitation(invId, action)}
          onMarkAllRead={handleMarkAllRead}
          onNotify={notify}
        />
      ) : (
        <DashboardShell
          activeTab={dashboardTab}
          onChangeTab={setDashboardTab}
          user={user}
          theme={theme}
          fontSize={fontSize}
          onToggleTheme={toggleTheme}
          onChangeFontSize={setFontSize}
          onLogout={handleLogout}
          projects={projects}
          rooms={rooms}
          notifications={notifications}
          unreadCount={unreadCount}
          incomingInvitations={incomingInvitations}
          events={events}
          topicOffsets={topicOffsets}
          onCreateProject={handleCreateProject}
          onUpdateProject={handleUpdateProject}
          onDeleteProject={handleDeleteProject}
          onCreateRoom={handleCreateRoom}
          onDeleteRoom={handleDeleteRoom}
          onJoinRoomByCode={handleJoinByCode}
          onOpenRoom={handleOpenRoom}
          onOpenProjectRoom={handleOpenProjectRoom}
          onRespondInvitation={(invId, action) => handleRespondInvitation(invId, action)}
          onMarkNotificationRead={handleMarkRead}
          onMarkAllRead={handleMarkAllRead}
          onDeleteNotification={handleDeleteNotification}
          onUpdateProfile={handleUpdateProfile}
          onNotify={notify}
        />
      )}

      <ToastStack
        toasts={toasts}
        onDismiss={dismissToast}
        onRespondInvitation={(invId, action, tId) => void handleRespondInvitation(invId, action, tId)}
        onOpenRoom={(roomId, tId) => {
          dismissToast(tId);
          void handleOpenRoom(roomId);
        }}
      />
    </>
  );
}
