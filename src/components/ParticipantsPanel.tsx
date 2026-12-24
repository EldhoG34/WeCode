import { useState, type FormEvent } from 'react';
import { Check, Copy, Link2, Trash2, UserPlus } from 'lucide-react';
import { Avatar } from './Avatar';
import { buildRoomInviteUrl } from '../lib/format';
import type { PresenceParticipant, RoomDetail, RoomRole } from '../shared/types';

interface ParticipantsPanelProps {
  room: RoomDetail;
  participants: PresenceParticipant[];
  currentUserId: string;
  canManage: boolean;
  onInvite: (email: string, role: 'admin' | 'editor' | 'viewer', message: string) => Promise<void>;
  onUpdateRole: (userId: string, role: 'admin' | 'editor' | 'viewer') => Promise<void>;
  onRemoveMember: (userId: string) => Promise<void>;
  onTogglePublicLink: (enabled: boolean, defaultRole: 'editor' | 'viewer') => Promise<void>;
}

export function ParticipantsPanel({
  room,
  participants,
  currentUserId,
  canManage,
  onInvite,
  onUpdateRole,
  onRemoveMember,
  onTogglePublicLink,
}: ParticipantsPanelProps) {
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'editor' | 'viewer'>('editor');
  const [inviteMessage, setInviteMessage] = useState('');
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteOk, setInviteOk] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const onlineMap = new Map(participants.map((p) => [p.userId, p]));

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setInviting(true);
    setInviteError(null);
    setInviteOk(null);
    try {
      await onInvite(email.trim(), inviteRole, inviteMessage.trim());
      setInviteOk(`Invitation sent to ${email.trim()}.`);
      setEmail('');
      setInviteMessage('');
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Unable to send invitation.');
    } finally {
      setInviting(false);
    }
  }

  function copyShareLink() {
    void navigator.clipboard.writeText(buildRoomInviteUrl(room.code));
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  }

  const sortedMembers = [...room.members].sort((a, b) => {
    const aOn = onlineMap.has(a.userId) ? 1 : 0;
    const bOn = onlineMap.has(b.userId) ? 1 : 0;
    if (aOn !== bOn) return bOn - aOn;
    return a.displayName.localeCompare(b.displayName);
  });

  return (
    <div className="flex h-full flex-col overflow-y-auto p-3 space-y-5">
      {/* Share Link Box */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
          <span className="inline-flex items-center gap-1.5">
            <Link2 className="h-3.5 w-3.5 text-blue-500" />
            Invite link
          </span>
          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {room.code}
          </span>
        </div>

        <button
          type="button"
          onClick={copyShareLink}
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 hover:bg-slate-100 dark:border-[#273041] dark:bg-[#0D1117] dark:text-slate-200 dark:hover:bg-white/[0.04] transition-colors"
        >
          <span className="truncate font-mono text-[11px]">?room={room.code}</span>
          {copiedLink ? (
            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
          ) : (
            <Copy className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          )}
        </button>

        {canManage && (
          <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={room.isPublicLinkEnabled}
                onChange={(e) => void onTogglePublicLink(e.target.checked, room.defaultLinkRole)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Allow link join
            </label>
            {room.isPublicLinkEnabled && (
              <select
                value={room.defaultLinkRole}
                onChange={(e) => void onTogglePublicLink(true, e.target.value as 'editor' | 'viewer')}
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 dark:border-[#273041] dark:bg-[#151A23] dark:text-slate-200"
              >
                <option value="editor">as Editor</option>
                <option value="viewer">as Viewer</option>
              </select>
            )}
          </div>
        )}
      </div>

      {/* Invite Form */}
      {canManage && (
        <form onSubmit={handleInvite} className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-[#1E2532]">
          <p className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
            <UserPlus className="h-3.5 w-3.5 text-blue-500" />
            Invite collaborator
          </p>
          <input
            type="text"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email or @username"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
          />
          <div className="flex items-center gap-2">
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as 'admin' | 'editor' | 'viewer')}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
            >
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
              <option value="admin">Admin</option>
            </select>
            <input
              type="text"
              value={inviteMessage}
              onChange={(e) => setInviteMessage(e.target.value)}
              placeholder="Optional note"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
            />
          </div>
          {inviteError && <p className="text-[11px] text-red-500">{inviteError}</p>}
          {inviteOk && <p className="text-[11px] text-emerald-500">{inviteOk}</p>}
          <button
            type="submit"
            disabled={inviting || !email.trim()}
            className="w-full rounded-lg bg-blue-600 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            {inviting ? 'Sending...' : 'Send invitation'}
          </button>
        </form>
      )}

      {/* Member Roster */}
      <div className="space-y-2 pt-4 border-t border-slate-200 dark:border-[#1E2532]">
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="font-medium text-slate-700 dark:text-slate-200">Members</span>
          <span className="tabular-nums font-mono text-[11px]">
            {participants.length} online · {room.members.length} total
          </span>
        </div>

        <ul className="divide-y divide-slate-200 dark:divide-[#1E2532]">
          {sortedMembers.map((member) => {
            const live = onlineMap.get(member.userId);
            const isSelf = member.userId === currentUserId;
            return (
              <li key={member.userId} className="flex items-center justify-between gap-2 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={member.displayName} color={member.avatarColor} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                      {member.displayName}
                      {isSelf && <span className="ml-1 text-[10px] text-slate-400">(you)</span>}
                    </p>
                    <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {live
                        ? live.activeFileName
                          ? `Online · ${live.activeFileName}${live.cursor ? `:${live.cursor.lineNumber}` : ''}`
                          : 'Online'
                        : `@${member.username}`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {canManage && member.role !== 'owner' ? (
                    <>
                      <select
                        value={member.role}
                        onChange={(e) => void onUpdateRole(member.userId, e.target.value as 'admin' | 'editor' | 'viewer')}
                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] capitalize text-slate-700 dark:border-[#273041] dark:bg-[#151A23] dark:text-slate-300"
                      >
                        <option value="admin">admin</option>
                        <option value="editor">editor</option>
                        <option value="viewer">viewer</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void onRemoveMember(member.userId)}
                        title="Remove member"
                        className="rounded p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-500"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </>
                  ) : (
                    <span className="text-[11px] capitalize text-slate-500 dark:text-slate-400">
                      {member.role as RoomRole}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
