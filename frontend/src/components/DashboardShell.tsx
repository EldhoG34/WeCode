import { useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bell,
  Check,
  Code2,
  Copy,
  FolderGit2,
  LogOut,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { buildRoomInviteUrl, formatClockTime, formatRelativeTime, LANGUAGE_LABELS } from '../lib/format';
import type {
  BrokerEventRecord,
  EventTopic,
  InvitationRecord,
  NotificationRecord,
  ProjectSummary,
  RoomSummary,
  SupportedLanguage,
  UserPublic,
} from '../shared/types';
import { Avatar } from './Avatar';

export type DashboardTab = 'projects' | 'rooms' | 'notifications' | 'events' | 'profile';

interface DashboardShellProps {
  activeTab: DashboardTab;
  onChangeTab: (tab: DashboardTab) => void;
  user: UserPublic;
  theme: 'dark' | 'light';
  fontSize: number;
  onToggleTheme: () => void;
  onChangeFontSize: (size: number) => void;
  onLogout: () => void;
  projects: ProjectSummary[];
  rooms: RoomSummary[];
  notifications: NotificationRecord[];
  unreadCount: number;
  incomingInvitations: InvitationRecord[];
  events: BrokerEventRecord[];
  topicOffsets: Record<EventTopic, number>;
  onCreateProject: (input: {
    name: string;
    description: string;
    primaryLanguage: SupportedLanguage;
  }) => Promise<void>;
  onUpdateProject: (
    id: string,
    input: { name: string; description: string; primaryLanguage: SupportedLanguage },
  ) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onCreateRoom: (input: {
    name: string;
    description: string;
    projectId: string;
    isPublicLinkEnabled: boolean;
    defaultLinkRole: 'editor' | 'viewer';
  }) => Promise<void>;
  onDeleteRoom: (id: string) => Promise<void>;
  onJoinRoomByCode: (code: string) => Promise<void>;
  onOpenRoom: (roomId: string) => Promise<void>;
  onOpenProjectRoom: (projectId: string) => Promise<void>;
  onRespondInvitation: (invitationId: string, action: 'accept' | 'decline') => Promise<void>;
  onMarkNotificationRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onDeleteNotification: (id: string) => Promise<void>;
  onUpdateProfile: (input: { displayName: string; bio: string; avatarColor: string }) => Promise<void>;
  onNotify: (title: string, body: string, category?: 'info' | 'success' | 'error') => void;
}

const AVATAR_SWATCHES = ['#3B82F6', '#0EA5E9', '#14B8A6', '#10B981', '#F59E0B', '#F97316', '#EC4899', '#6366F1'];

const CREATE_LANGUAGES: SupportedLanguage[] = [
  'typescript',
  'javascript',
  'python',
  'java',
  'html',
  'cpp',
  'go',
];

export function DashboardShell({
  activeTab,
  onChangeTab,
  user,
  theme,
  fontSize,
  onToggleTheme,
  onChangeFontSize,
  onLogout,
  projects,
  rooms,
  notifications,
  unreadCount,
  incomingInvitations,
  events,
  topicOffsets,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onCreateRoom,
  onDeleteRoom,
  onJoinRoomByCode,
  onOpenRoom,
  onOpenProjectRoom,
  onRespondInvitation,
  onMarkNotificationRead,
  onMarkAllRead,
  onDeleteNotification,
  onUpdateProfile,
  onNotify,
}: DashboardShellProps) {
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<'all' | 'owned' | 'shared'>('all');
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread' | 'invitation' | 'mention'>('all');
  const [topicFilter, setTopicFilter] = useState<'all' | EventTopic>('all');
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectSummary | null>(null);
  const [showRoomModal, setShowRoomModal] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<BrokerEventRecord | null>(null);

  // Project form state
  const [pName, setPName] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pLang, setPLang] = useState<SupportedLanguage>('typescript');
  const [pBusy, setPBusy] = useState(false);
  const [pErr, setPErr] = useState<string | null>(null);

  // Room form state
  const [rName, setRName] = useState('');
  const [rDesc, setRDesc] = useState('');
  const [rProjectId, setRProjectId] = useState('');
  const [rPublic, setRPublic] = useState(true);
  const [rDefaultRole, setRDefaultRole] = useState<'editor' | 'viewer'>('editor');
  const [rBusy, setRBusy] = useState(false);
  const [rErr, setRErr] = useState<string | null>(null);

  // Profile form state
  const [profName, setProfName] = useState(user.displayName);
  const [profBio, setProfBio] = useState(user.bio);
  const [profColor, setProfColor] = useState(user.avatarColor);
  const [profSaving, setProfSaving] = useState(false);

  const pendingInvitesCount = incomingInvitations.filter((i) => i.status === 'pending').length;

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (projectFilter === 'owned' && !p.isOwner) return false;
      if (projectFilter === 'shared' && p.isOwner) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.primaryLanguage.toLowerCase().includes(q)
      );
    });
  }, [projects, projectFilter, search]);

  const filteredRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rooms.filter((r) => {
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.projectName.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q)
      );
    });
  }, [rooms, search]);

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (notifFilter === 'unread') return !n.read;
      if (notifFilter === 'invitation') return n.category === 'invitation';
      if (notifFilter === 'mention') return n.category === 'mention';
      return true;
    });
  }, [notifications, notifFilter]);

  const filteredEvents = useMemo(() => {
    return events.filter((e) => (topicFilter === 'all' ? true : e.topic === topicFilter));
  }, [events, topicFilter]);

  const ownedProjects = useMemo(() => projects.filter((p) => p.isOwner), [projects]);

  function openNewProjectModal() {
    setEditingProject(null);
    setPName('');
    setPDesc('');
    setPLang('typescript');
    setPErr(null);
    setShowProjectModal(true);
  }

  function openEditProjectModal(project: ProjectSummary) {
    setEditingProject(project);
    setPName(project.name);
    setPDesc(project.description);
    setPLang(project.primaryLanguage);
    setPErr(null);
    setShowProjectModal(true);
  }

  async function submitProjectForm(e: FormEvent) {
    e.preventDefault();
    setPErr(null);
    setPBusy(true);
    try {
      if (editingProject) {
        await onUpdateProject(editingProject.id, {
          name: pName.trim(),
          description: pDesc.trim(),
          primaryLanguage: pLang,
        });
      } else {
        await onCreateProject({
          name: pName.trim(),
          description: pDesc.trim(),
          primaryLanguage: pLang,
        });
      }
      setShowProjectModal(false);
    } catch (err) {
      setPErr(err instanceof Error ? err.message : 'Unable to save project.');
    } finally {
      setPBusy(false);
    }
  }

  function openNewRoomModal() {
    setRName('');
    setRDesc('');
    setRProjectId(ownedProjects[0]?.id ?? '');
    setRPublic(true);
    setRDefaultRole('editor');
    setRErr(null);
    setShowRoomModal(true);
  }

  async function submitRoomForm(e: FormEvent) {
    e.preventDefault();
    setRErr(null);
    setRBusy(true);
    try {
      await onCreateRoom({
        name: rName.trim(),
        description: rDesc.trim(),
        projectId: rProjectId,
        isPublicLinkEnabled: rPublic,
        defaultLinkRole: rDefaultRole,
      });
      setShowRoomModal(false);
    } catch (err) {
      setRErr(err instanceof Error ? err.message : 'Unable to create room.');
    } finally {
      setRBusy(false);
    }
  }

  async function handleJoinCodeSubmit(e: FormEvent) {
    e.preventDefault();
    if (!joinCode.trim()) return;
    try {
      await onJoinRoomByCode(joinCode.trim());
      setJoinCode('');
    } catch (err) {
      onNotify('Cannot join room', err instanceof Error ? err.message : 'Room not found.', 'error');
    }
  }

  function copyLink(code: string) {
    void navigator.clipboard.writeText(buildRoomInviteUrl(code));
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1600);
    onNotify('Invite link copied', `Room code ${code} copied to clipboard.`, 'info');
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setProfSaving(true);
    try {
      await onUpdateProfile({
        displayName: profName.trim(),
        bio: profBio.trim(),
        avatarColor: profColor,
      });
      onNotify('Profile saved', 'Your account details have been updated.', 'success');
    } catch (err) {
      onNotify('Update failed', err instanceof Error ? err.message : 'Unable to update profile.', 'error');
    } finally {
      setProfSaving(false);
    }
  }

  const navItems: Array<{ id: DashboardTab; label: string; icon: typeof FolderGit2; count?: number }> = [
    { id: 'projects', label: 'Projects', icon: FolderGit2, count: projects.length },
    { id: 'rooms', label: 'Rooms', icon: Users, count: rooms.length },
    { id: 'notifications', label: 'Notifications', icon: Bell, count: unreadCount + pendingInvitesCount > 0 ? unreadCount : undefined },
    { id: 'events', label: 'Event log', icon: Activity },
    { id: 'profile', label: 'Settings', icon: Settings },
  ];

  const pageTitle: Record<DashboardTab, string> = {
    projects: 'Projects',
    rooms: 'Collaborative Rooms',
    notifications: 'Notifications & Invitations',
    events: 'Event Stream Log',
    profile: 'Profile & Preferences',
  };

  return (
    <div className="flex min-h-screen w-full bg-slate-50 text-slate-900 dark:bg-[#0D1117] dark:text-[#E6EDF3]">
      {/* Persistent Sidebar */}
      <aside className="hidden md:flex w-[240px] shrink-0 flex-col border-r border-slate-200 bg-white dark:border-[#1E2532] dark:bg-[#11161F]">
        <div className="flex h-16 items-center gap-2.5 px-5 border-b border-slate-200 dark:border-[#1E2532]">
          <Code2 className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">WeCode</span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onChangeTab(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-blue-600/10 text-blue-700 font-semibold dark:bg-blue-500/15 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.04] dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {item.count !== undefined && item.count > 0 && (
                  <span className={`font-mono text-[11px] tabular-nums ${active ? 'text-blue-600 dark:text-blue-300' : 'text-slate-400'}`}>
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-3 dark:border-[#1E2532]">
          <div className="flex items-center gap-2.5 px-2 py-2">
            <Avatar name={user.displayName} color={user.avatarColor} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">{user.displayName}</p>
              <p className="truncate text-[11px] font-mono text-slate-500 dark:text-slate-400">@{user.username}</p>
            </div>
          </div>
          <div className="mt-1 flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleTheme}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/5"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-slate-600 hover:bg-red-500/10 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex flex-1 min-w-0 flex-col">
        {/* Top Header */}
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 dark:border-[#1E2532] dark:bg-[#11161F]">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="font-display text-lg font-bold tracking-tight truncate">
              {pageTitle[activeTab]}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {(activeTab === 'projects' || activeTab === 'rooms') && (
              <div className="relative hidden sm:block">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={activeTab === 'projects' ? 'Search projects...' : 'Search rooms...'}
                  className="w-56 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-[#273041] dark:bg-[#0D1117] dark:text-slate-100"
                />
              </div>
            )}

            {activeTab === 'rooms' ? (
              <button
                type="button"
                onClick={openNewRoomModal}
                disabled={ownedProjects.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                New room
              </button>
            ) : activeTab === 'notifications' && unreadCount > 0 ? (
              <button
                type="button"
                onClick={() => void onMarkAllRead()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#273041] dark:text-slate-200 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
              >
                <Check className="h-3.5 w-3.5" />
                Mark all read
              </button>
            ) : (
              <button
                type="button"
                onClick={openNewProjectModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                New project
              </button>
            )}
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="flex md:hidden items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 dark:border-[#1E2532] dark:bg-[#11161F]">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeTab(item.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* View Content */}
        <main className="flex-1 overflow-y-auto p-6 lg:p-8 max-w-6xl w-full">
          {/* PROJECTS VIEW */}
          {activeTab === 'projects' && (
            <div className="space-y-6">
              {/* Compact Metrics Row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pb-6 border-b border-slate-200 dark:border-[#1E2532]">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Projects</p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums">{projects.length}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Active rooms</p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums">{rooms.length}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Unread alerts</p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums">{unreadCount}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Pending invites</p>
                  <p className="mt-1 font-display text-2xl font-bold tabular-nums">{pendingInvitesCount}</p>
                </div>
              </div>

              {/* Filter Control */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-[#151A23]">
                  {(['all', 'owned', 'shared'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setProjectFilter(f)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                        projectFilter === f
                          ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232B3B] dark:text-white'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {f === 'all' ? 'All projects' : f}
                    </button>
                  ))}
                </div>
              </div>

              {filteredProjects.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-12 text-center dark:border-[#273041]">
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No projects match your filter</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Create a new project to start coding with your team.
                  </p>
                  <button
                    type="button"
                    onClick={openNewProjectModal}
                    className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
                  >
                    Create project
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredProjects.map((project) => (
                    <article
                      key={project.id}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-blue-500/40 dark:border-[#1E2532] dark:bg-[#151A23] dark:hover:border-blue-500/40"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {project.name}
                          </h2>
                          {project.isOwner && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openEditProjectModal(project)}
                                className="text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 px-1.5 py-0.5"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteProject(project.id)}
                                className="rounded p-1 text-slate-400 hover:bg-red-500/10 hover:text-red-500"
                                title="Delete project"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400 line-clamp-2 min-h-[2.25rem]">
                          {project.description || 'Collaborative software development workspace.'}
                        </p>
                      </div>

                      <div className="mt-5 pt-3.5 border-t border-slate-100 dark:border-[#1E2532] flex items-center justify-between gap-2">
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          <span>{LANGUAGE_LABELS[project.primaryLanguage]}</span>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span>{project.fileCount} files</span>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span>{formatRelativeTime(project.updatedAt)}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void onOpenProjectRoom(project.id)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-500 dark:text-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Open
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ROOMS VIEW */}
          {activeTab === 'rooms' && (
            <div className="space-y-6">
              {/* Join by code inline bar */}
              <form
                onSubmit={handleJoinCodeSubmit}
                className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E2532] dark:bg-[#151A23]"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Join a room by invitation code</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Enter a 6-character code shared by a teammate to jump straight into their workspace.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="ABC-123"
                    className="w-32 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs uppercase text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={!joinCode.trim()}
                    className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Join room
                  </button>
                </div>
              </form>

              {filteredRooms.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-12 text-center dark:border-[#273041]">
                  <p className="text-sm font-medium">No collaborative rooms yet</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Create a room from any owned project to invite teammates.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-[#1E2532] dark:bg-[#151A23]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E2532] dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-3 font-medium">Room</th>
                        <th className="px-4 py-3 font-medium">Code</th>
                        <th className="px-4 py-3 font-medium">Role</th>
                        <th className="px-4 py-3 font-medium text-right">Members</th>
                        <th className="px-4 py-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#1E2532]">
                      {filteredRooms.map((room) => (
                        <tr key={room.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.02]">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-slate-900 dark:text-slate-100">{room.name}</p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {room.projectName} · {LANGUAGE_LABELS[room.primaryLanguage]}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => copyLink(room.code)}
                              className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-600 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400"
                            >
                              {room.code}
                              {copiedCode === room.code ? (
                                <Check className="h-3 w-3 text-emerald-500" />
                              ) : (
                                <Copy className="h-3 w-3 text-slate-400" />
                              )}
                            </button>
                          </td>
                          <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-300">
                            {room.myRole}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                            {room.activeCount > 0 ? `${room.activeCount} live / ` : ''}
                            {room.memberCount}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void onOpenRoom(room.id)}
                                className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-500 cursor-pointer"
                              >
                                Enter
                              </button>
                              {room.ownerId === user.id && (
                                <button
                                  type="button"
                                  onClick={() => void onDeleteRoom(room.id)}
                                  className="rounded p-1 text-slate-400 hover:bg-red-500/10 hover:text-red-500"
                                  title="Delete room"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* NOTIFICATIONS VIEW */}
          {activeTab === 'notifications' && (
            <div className="space-y-6">
              {pendingInvitesCount > 0 && (
                <section className="space-y-3">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Pending invitations
                  </h2>
                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-[#1E2532] dark:border-[#1E2532] dark:bg-[#151A23]">
                    {incomingInvitations
                      .filter((inv) => inv.status === 'pending')
                      .map((inv) => (
                        <div key={inv.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4">
                          <div>
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {inv.roomName}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                              {inv.inviterName} invited you to {inv.projectName} as {inv.role} · {formatRelativeTime(inv.createdAt)}
                            </p>
                            {inv.message && (
                              <p className="mt-1 text-xs italic text-slate-600 dark:text-slate-300">“{inv.message}”</p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => void onRespondInvitation(inv.id, 'accept')}
                              className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              onClick={() => void onRespondInvitation(inv.id, 'decline')}
                              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#273041] dark:text-slate-300 dark:hover:bg-white/5"
                            >
                              Decline
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                </section>
              )}

              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-[#151A23]">
                {(['all', 'unread', 'invitation', 'mention'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setNotifFilter(f)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                      notifFilter === f
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232B3B] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>

              {filteredNotifications.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center dark:border-[#273041]">
                  <p className="text-xs text-slate-500 dark:text-slate-400">No notifications in this view.</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-[#1E2532] dark:border-[#1E2532] dark:bg-[#151A23]">
                  {filteredNotifications.map((n) => (
                    <div
                      key={n.id}
                      className={`flex items-start justify-between gap-3 p-4 ${n.read ? 'opacity-75' : 'bg-blue-500/[0.03]'}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{n.title}</p>
                          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                            {n.topic} · {formatRelativeTime(n.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{n.body}</p>
                        <div className="mt-2 flex items-center gap-3 text-xs">
                          {n.invitationId && n.invitationStatus === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void onRespondInvitation(n.invitationId!, 'accept')}
                                className="font-semibold text-blue-600 hover:underline dark:text-blue-400"
                              >
                                Accept
                              </button>
                              <button
                                type="button"
                                onClick={() => void onRespondInvitation(n.invitationId!, 'decline')}
                                className="text-slate-500 hover:underline dark:text-slate-400"
                              >
                                Decline
                              </button>
                            </>
                          )}
                          {n.roomId && (
                            <button
                              type="button"
                              onClick={() => void onOpenRoom(n.roomId!)}
                              className="text-blue-600 hover:underline dark:text-blue-400"
                            >
                              Open room
                            </button>
                          )}
                          {!n.read && (
                            <button
                              type="button"
                              onClick={() => void onMarkNotificationRead(n.id)}
                              className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onDeleteNotification(n.id)}
                        className="rounded p-1 text-slate-400 hover:bg-red-500/10 hover:text-red-500 shrink-0"
                        aria-label="Delete notification"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* EVENT STREAM LOG */}
          {activeTab === 'events' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pb-4 border-b border-slate-200 dark:border-[#1E2532]">
                {(Object.keys(topicOffsets) as EventTopic[]).map((topic) => (
                  <div key={topic}>
                    <p className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">{topic}</p>
                    <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">{topicOffsets[topic]}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-fit dark:bg-[#151A23]">
                {(['all', 'room.invitations', 'project.updates', 'collaboration.activity', 'chat.mentions', 'execution.completed'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTopicFilter(t)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      topicFilter === t
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232B3B] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {t === 'all' ? 'All topics' : t}
                  </button>
                ))}
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-[#1E2532] dark:bg-[#151A23]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500 dark:border-[#1E2532] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Topic</th>
                      <th className="px-4 py-2.5 font-medium">P/Offset</th>
                      <th className="px-4 py-2.5 font-medium">Summary</th>
                      <th className="px-4 py-2.5 font-medium">Actor</th>
                      <th className="px-4 py-2.5 font-medium text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1E2532]">
                    {filteredEvents.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
                          No events recorded yet.
                        </td>
                      </tr>
                    ) : (
                      filteredEvents.map((ev) => (
                        <tr
                          key={ev.id}
                          onClick={() => setSelectedEvent(selectedEvent?.id === ev.id ? null : ev)}
                          className="cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.02]"
                        >
                          <td className="px-4 py-2.5 font-mono text-[11px] text-blue-600 dark:text-blue-400 whitespace-nowrap">
                            {ev.topic}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            p{ev.partition}:{ev.offset}
                          </td>
                          <td className="px-4 py-2.5 text-slate-800 dark:text-slate-200">
                            {ev.summary}
                          </td>
                          <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {ev.actorName}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-[11px] tabular-nums text-slate-400 whitespace-nowrap">
                            {formatClockTime(ev.createdAt)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {selectedEvent && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#1E2532] dark:bg-[#151A23]">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {selectedEvent.eventType} · {selectedEvent.id}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedEvent(null)}
                      className="text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      Close
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-lg bg-slate-50 p-3 font-mono text-[11px] text-slate-800 dark:bg-[#0D1117] dark:text-slate-200">
                    {JSON.stringify(selectedEvent, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* PROFILE & PREFERENCES */}
          {activeTab === 'profile' && (
            <div className="max-w-xl space-y-6">
              <form
                onSubmit={handleSaveProfile}
                className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2532] dark:bg-[#151A23]"
              >
                <div className="flex items-center gap-4 pb-4 border-b border-slate-200 dark:border-[#1E2532]">
                  <Avatar name={profName || user.displayName} color={profColor} size="lg" />
                  <div>
                    <p className="text-sm font-semibold">{user.displayName}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {user.email} · @{user.username}
                    </p>
                  </div>
                </div>

                <div>
                  <label htmlFor="prof-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Display name
                  </label>
                  <input
                    id="prof-name"
                    type="text"
                    required
                    minLength={2}
                    value={profName}
                    onChange={(e) => setProfName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="prof-bio" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    Bio
                  </label>
                  <textarea
                    id="prof-bio"
                    rows={3}
                    value={profBio}
                    onChange={(e) => setProfBio(e.target.value)}
                    placeholder="What are you building?"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
                  />
                </div>

                <div>
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                    Cursor & avatar color
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {AVATAR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => setProfColor(swatch)}
                        className={`h-7 w-7 rounded-full transition-transform ${
                          profColor === swatch ? 'scale-110 ring-2 ring-offset-2 ring-blue-500 dark:ring-offset-[#151A23]' : ''
                        }`}
                        style={{ backgroundColor: swatch }}
                        aria-label={`Select color ${swatch}`}
                      />
                    ))}
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={profSaving}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                  >
                    {profSaving ? 'Saving...' : 'Save profile'}
                  </button>
                </div>
              </form>

              <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 dark:border-[#1E2532] dark:bg-[#151A23]">
                <h2 className="text-sm font-semibold">Editor preferences</h2>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-xs text-slate-600 dark:text-slate-400">Interface theme</span>
                  <button
                    type="button"
                    onClick={onToggleTheme}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-[#273041]"
                  >
                    {theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-xs text-slate-600 dark:text-slate-400">Editor font size</span>
                  <select
                    value={fontSize}
                    onChange={(e) => onChangeFontSize(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-[#273041] dark:bg-[#0D1117]"
                  >
                    {[12, 13, 14, 15, 16, 18].map((sz) => (
                      <option key={sz} value={sz}>
                        {sz}px
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Create / Edit Project Modal */}
      {showProjectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={submitProjectForm}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-[#2B3445] dark:bg-[#151A23] space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">
                {editingProject ? 'Edit project' : 'Create project'}
              </h2>
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label htmlFor="prj-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Project name
              </label>
              <input
                id="prj-name"
                type="text"
                required
                minLength={2}
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="Order Service API"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="prj-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Description
              </label>
              <textarea
                id="prj-desc"
                rows={2}
                value={pDesc}
                onChange={(e) => setPDesc(e.target.value)}
                placeholder="Short summary for collaborators"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="prj-lang" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Primary language
              </label>
              <select
                id="prj-lang"
                value={pLang}
                onChange={(e) => setPLang(e.target.value as SupportedLanguage)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
              >
                {CREATE_LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {LANGUAGE_LABELS[lang]}
                  </option>
                ))}
              </select>
            </div>

            {pErr && <p className="text-xs text-red-500">{pErr}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowProjectModal(false)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#273041] dark:text-slate-300 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={pBusy}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {pBusy ? 'Saving...' : editingProject ? 'Save changes' : 'Create project'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Room Modal */}
      {showRoomModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
          <form
            onSubmit={submitRoomForm}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-[#2B3445] dark:bg-[#151A23] space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">New collaborative room</h2>
              <button
                type="button"
                onClick={() => setShowRoomModal(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label htmlFor="rm-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Room name
              </label>
              <input
                id="rm-name"
                type="text"
                required
                minLength={2}
                value={rName}
                onChange={(e) => setRName(e.target.value)}
                placeholder="Pair Programming Session"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="rm-prj" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Linked project
              </label>
              <select
                id="rm-prj"
                required
                value={rProjectId}
                onChange={(e) => setRProjectId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
              >
                {ownedProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rPublic}
                  onChange={(e) => setRPublic(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                Allow joining via link
              </label>
              {rPublic && (
                <select
                  value={rDefaultRole}
                  onChange={(e) => setRDefaultRole(e.target.value as 'editor' | 'viewer')}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-[#2B3445] dark:bg-[#0D1117]"
                >
                  <option value="editor">as Editor</option>
                  <option value="viewer">as Viewer</option>
                </select>
              )}
            </div>

            {rErr && <p className="text-xs text-red-500">{rErr}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRoomModal(false)}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#273041] dark:text-slate-300 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={rBusy || !rProjectId}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                {rBusy ? 'Creating...' : 'Create and open'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
