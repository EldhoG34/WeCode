import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Code2, Send } from 'lucide-react';
import { Avatar } from './Avatar';
import { formatClockTime } from '../lib/format';
import type { ChatMessage, RoomMember, SupportedLanguage } from '../shared/types';

interface ChatPanelProps {
  messages: ChatMessage[];
  members: RoomMember[];
  currentUserId: string;
  activeFileName: string | null;
  activeLanguage: SupportedLanguage;
  selectedCode: string;
  onSendMessage: (payload: {
    text: string;
    codeSnippet?: { fileName: string; language: SupportedLanguage; code: string };
  }) => Promise<void>;
  onInsertSnippet?: (code: string) => void;
  canEdit: boolean;
}

export function ChatPanel({
  messages,
  members,
  currentUserId,
  activeFileName,
  activeLanguage,
  selectedCode,
  onSendMessage,
  onInsertSnippet,
  canEdit,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [includeSnippet, setIncludeSnippet] = useState(false);
  const [sending, setSending] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return members
      .filter((m) => m.userId !== currentUserId)
      .filter(
        (m) =>
          m.username.toLowerCase().includes(q) ||
          m.displayName.toLowerCase().includes(q),
      )
      .slice(0, 5);
  }, [mentionQuery, members, currentUserId]);

  function handleTextChange(val: string) {
    setText(val);
    const match = val.match(/(?:^|\s)@([a-zA-Z0-9_.-]*)$/);
    setMentionQuery(match ? match[1] : null);
  }

  function applyMention(username: string) {
    const updated = text.replace(/@([a-zA-Z0-9_.-]*)$/, `@${username} `);
    setText(updated);
    setMentionQuery(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    const attach = includeSnippet && selectedCode.trim().length > 0;
    if ((!trimmed && !attach) || sending) return;

    setSending(true);
    try {
      await onSendMessage({
        text: trimmed || `Shared snippet from ${activeFileName ?? 'editor'}`,
        codeSnippet: attach
          ? {
              fileName: activeFileName ?? 'snippet',
              language: activeLanguage,
              code: selectedCode,
            }
          : undefined,
      });
      setText('');
      setIncludeSnippet(false);
      setMentionQuery(null);
    } finally {
      setSending(false);
    }
  }

  function renderMentionedText(body: string) {
    const parts = body.split(/(@[a-zA-Z0-9_.-]+)/g);
    return parts.map((part, idx) =>
      part.startsWith('@') ? (
        <span key={idx} className="font-semibold text-blue-600 dark:text-blue-400">
          {part}
        </span>
      ) : (
        <span key={idx}>{part}</span>
      ),
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {messages.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center dark:border-[#273041]">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-200">No messages yet</p>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Start a conversation with teammates. Type <span className="font-mono">@handle</span> to send a notification.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="flex items-start gap-2.5">
              <Avatar name={msg.displayName} color={msg.avatarColor} size="xs" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {msg.displayName}
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                    {formatClockTime(msg.createdAt)}
                  </span>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">
                  {renderMentionedText(msg.text)}
                </p>
                {msg.codeSnippet && (
                  <div className="mt-1.5 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-[#273041] dark:bg-[#0D1117]">
                    <div className="flex items-center justify-between border-b border-slate-200 px-2.5 py-1 text-[10px] dark:border-[#1E2532]">
                      <span className="font-mono text-slate-500 dark:text-slate-400 truncate">
                        {msg.codeSnippet.fileName}
                      </span>
                      {canEdit && onInsertSnippet && (
                        <button
                          type="button"
                          onClick={() => onInsertSnippet(msg.codeSnippet!.code)}
                          className="text-blue-600 hover:underline dark:text-blue-400 shrink-0 ml-2"
                        >
                          Insert
                        </button>
                      )}
                    </div>
                    <pre className="max-h-36 overflow-auto p-2 font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200">
                      <code>{msg.codeSnippet.code}</code>
                    </pre>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={handleSubmit} className="relative border-t border-slate-200 p-3 dark:border-[#1E2532]">
        {mentionCandidates.length > 0 && (
          <div className="absolute right-3 bottom-full left-3 mb-1.5 rounded-lg border border-slate-200 bg-white shadow-lg dark:border-[#2B3445] dark:bg-[#151A23] overflow-hidden z-20">
            {mentionCandidates.map((m) => (
              <button
                key={m.userId}
                type="button"
                onClick={() => applyMention(m.username)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-white/5"
              >
                <Avatar name={m.displayName} color={m.avatarColor} size="xs" />
                <span className="font-medium text-slate-900 dark:text-slate-100">{m.displayName}</span>
                <span className="font-mono text-[11px] text-slate-400">@{m.username}</span>
              </button>
            ))}
          </div>
        )}

        {selectedCode.trim().length > 0 && (
          <label className="mb-2 flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={includeSnippet}
              onChange={(e) => setIncludeSnippet(e.target.checked)}
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <Code2 className="h-3.5 w-3.5 text-blue-500" />
            <span className="truncate">Attach selected snippet ({selectedCode.split('\n').length} lines)</span>
          </label>
        )}

        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={text}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit(e);
              }
            }}
            placeholder="Message room... (@handle to mention)"
            className="flex-1 resize-none rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={sending || (!text.trim() && !(includeSnippet && selectedCode.trim()))}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40"
            aria-label="Send chat message"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>
    </div>
  );
}
