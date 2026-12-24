import { useEffect, useRef, useState, type FormEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  Code2,
  Copy,
  Send,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { streamAiRequest } from '../lib/api';
import { formatClockTime } from '../lib/format';
import type { AiMessage, AiTaskMode, SupportedLanguage } from '../shared/types';

interface AiAssistantPanelProps {
  activeFileName: string | null;
  activeLanguage: SupportedLanguage;
  activeCode: string;
  selectedCode: string;
  lastError: string;
  canEdit: boolean;
  pendingDebugPrompt: string | null;
  onConsumePendingDebugPrompt: () => void;
  onApplyCode: (code: string) => void;
  onInsertCode: (code: string) => void;
}

const QUICK_ACTIONS: Array<{ mode: AiTaskMode; label: string; prompt: string }> = [
  { mode: 'explain', label: 'Explain', prompt: 'Explain how this code works step by step and note any edge cases.' },
  { mode: 'debug', label: 'Debug', prompt: 'Inspect this code for bugs, logic errors, or edge-case failures and propose a fix.' },
  { mode: 'optimize', label: 'Optimize', prompt: 'Optimize this code for readability, performance, and maintainability.' },
  { mode: 'generate', label: 'Add tests', prompt: 'Write clean unit tests or example usage verifying the main behavior.' },
];

export function AiAssistantPanel({
  activeFileName,
  activeLanguage,
  activeCode,
  selectedCode,
  lastError,
  canEdit,
  pendingDebugPrompt,
  onConsumePendingDebugPrompt,
  onApplyCode,
  onInsertCode,
}: AiAssistantPanelProps) {
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<AiTaskMode>('chat');
  const [streaming, setStreaming] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  async function runPrompt(promptText: string, taskMode: AiTaskMode) {
    const trimmed = promptText.trim();
    if (!trimmed || streaming) return;

    const userMsg: AiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      mode: taskMode,
      content: trimmed,
      fileName: activeFileName ?? undefined,
      createdAt: new Date().toISOString(),
    };

    const assistantId = `a_${Date.now()}`;
    const placeholder: AiMessage = {
      id: assistantId,
      role: 'assistant',
      mode: taskMode,
      content: '',
      createdAt: new Date().toISOString(),
    };

    const historySnapshot = messages
      .filter((m) => !m.error && m.content.trim().length > 0)
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg, placeholder]);
    setInput('');
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamAiRequest(
        {
          mode: taskMode,
          prompt: trimmed,
          fileName: activeFileName ?? undefined,
          language: activeLanguage,
          code: activeCode,
          selectedCode,
          lastError,
          history: historySnapshot,
        },
        (delta) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m)),
          );
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: m.content || 'Generation stopped.' }
              : m,
          ),
        );
      } else {
        const message = err instanceof Error ? err.message : 'Unable to reach AI assistant.';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: message, error: true }
              : m,
          ),
        );
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  }

  useEffect(() => {
    if (pendingDebugPrompt) {
      const prompt = `Diagnose and fix this error:\n${pendingDebugPrompt}`;
      onConsumePendingDebugPrompt();
      void runPrompt(prompt, 'debug');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingDebugPrompt]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void runPrompt(input, mode);
  }

  function handleCopy(key: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header / Context Info */}
      <div className="border-b border-slate-200 px-3 py-2.5 dark:border-[#1E2532] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-100">
            <Sparkles className="h-3.5 w-3.5 text-blue-500 shrink-0" />
            <span className="truncate">Coding Assistant</span>
          </div>
          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
            {selectedCode
              ? `Using selected snippet (${selectedCode.split('\n').length} lines)`
              : activeFileName
                ? `Context: ${activeFileName}`
                : 'Open a file for code context'}
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => setMessages([])}
            title="Clear conversation"
            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200 shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Quick Actions */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 px-3 py-2 dark:border-[#1E2532]">
        {QUICK_ACTIONS.map((action) => (
          <button
            key={action.label}
            type="button"
            disabled={streaming || !activeFileName}
            onClick={() => void runPrompt(action.prompt, action.mode)}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-600 disabled:opacity-40 dark:border-[#273041] dark:bg-[#151A23] dark:text-slate-300 dark:hover:border-blue-500/60 dark:hover:text-blue-300 transition-colors whitespace-nowrap shrink-0"
          >
            {action.label}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {messages.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center dark:border-[#273041]">
            <Code2 className="mx-auto h-6 w-6 text-slate-400 mb-2" />
            <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Ask anything about your code
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Generate functions, debug runtime errors, explain unfamiliar logic, or optimize the active file.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
              <div
                className={`max-w-[94%] rounded-xl px-3 py-2.5 text-xs ${
                  msg.role === 'user'
                    ? 'bg-blue-600 text-white'
                    : msg.error
                      ? 'w-full border border-red-500/30 bg-red-500/5 text-red-600 dark:text-red-400'
                      : 'w-full border border-slate-200 bg-slate-50 text-slate-800 dark:border-[#273041] dark:bg-[#151A23] dark:text-slate-200'
                }`}
              >
                {msg.role === 'user' ? (
                  <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                ) : (
                  <div className="wecode-prose">
                    {msg.content ? (
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          pre({ children }) {
                            return <>{children}</>;
                          },
                          code({ className, children, ...props }) {
                            const match = /language-(\w+)/.exec(className || '');
                            const rawCode = String(children).replace(/\n$/, '');
                            const isBlock = Boolean(match) || rawCode.includes('\n');
                            if (!isBlock) {
                              return (
                                <code className={className} {...props}>
                                  {children}
                                </code>
                              );
                            }
                            const copyId = `${msg.id}-${rawCode.slice(0, 16)}`;
                            return (
                              <div className="my-2 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-[#2B3445] dark:bg-[#0D1117]">
                                <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-100/80 px-2.5 py-1 text-[10px] dark:border-[#1E2532] dark:bg-[#11161F]">
                                  <span className="font-mono text-slate-500 dark:text-slate-400">
                                    {match?.[1] ?? 'code'}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleCopy(copyId, rawCode)}
                                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-white/10"
                                    >
                                      {copiedKey === copyId ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                                      {copiedKey === copyId ? 'Copied' : 'Copy'}
                                    </button>
                                    {canEdit && activeFileName && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => onInsertCode(rawCode)}
                                          className="rounded px-1.5 py-0.5 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-white/10"
                                        >
                                          Insert
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => onApplyCode(rawCode)}
                                          className="rounded bg-blue-600 px-1.5 py-0.5 font-medium text-white hover:bg-blue-500"
                                        >
                                          Apply
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                                <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200">
                                  <code>{rawCode}</code>
                                </pre>
                              </div>
                            );
                          },
                        }}
                      >
                        {msg.content}
                      </ReactMarkdown>
                    ) : (
                      <span className="text-slate-400">Thinking...</span>
                    )}
                  </div>
                )}
                <div className={`mt-1.5 text-[10px] tabular-nums ${msg.role === 'user' ? 'text-blue-100/80' : 'text-slate-400'}`}>
                  {formatClockTime(msg.createdAt)}
                </div>
              </div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="border-t border-slate-200 p-3 dark:border-[#1E2532]">
        <div className="mb-2 flex items-center gap-1 overflow-x-auto">
          {(['chat', 'generate', 'explain', 'debug', 'optimize'] as AiTaskMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                mode === m
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-slate-200'
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void runPrompt(input, mode);
              }
            }}
            placeholder={
              activeFileName
                ? `Ask about ${activeFileName}...`
                : 'Describe the code you want to generate...'
            }
            className="flex-1 resize-none rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-[#2B3445] dark:bg-[#0D1117] dark:text-slate-100"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-600 text-white hover:bg-red-500"
              aria-label="Stop generation"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40"
              aria-label="Send prompt"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
