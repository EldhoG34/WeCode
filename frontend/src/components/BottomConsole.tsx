import { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Play,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type { ExecutionResult } from '../shared/types';

export interface PreviewConsoleEntry {
  level: 'log' | 'info' | 'warn' | 'error' | 'clear';
  text: string;
}

interface BottomConsoleProps {
  result: ExecutionResult | null;
  running: boolean;
  runningMessage?: string;
  previewToken?: string;
  previewRunKey?: number;
  onStop?: () => void;
  onPreviewConsole?: (entry: PreviewConsoleEntry) => void;
  onClear: () => void;
  onClose: () => void;
  onAskAiDebug: (errorText: string) => void;
  onJumpToLine: (line: number) => void;
  markdownSource?: string;
}

export function BottomConsole({
  result,
  running,
  runningMessage,
  previewToken,
  previewRunKey,
  onStop,
  onPreviewConsole,
  onClear,
  onClose,
  onAskAiDebug,
  onJumpToLine,
  markdownSource,
}: BottomConsoleProps) {
  const [tab, setTab] = useState<'output' | 'preview' | 'diagnostics'>('output');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const onPreviewConsoleRef = useRef(onPreviewConsole);

  useEffect(() => {
    onPreviewConsoleRef.current = onPreviewConsole;
  }, [onPreviewConsole]);

  useEffect(() => {
    if (result?.mode === 'preview') {
      setTab('preview');
    } else if (result) {
      setTab('output');
    }
    // Only switch tabs automatically when a new run result arrives (not when live iframe logs update stdout/stderr)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.mode, result?.language, previewRunKey]);

  // Listen for sandboxed iframe console/error messages verified by source window & per-run nonce token
  useEffect(() => {
    if (!previewToken) return;
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as { __wecodePreviewToken?: unknown; level?: unknown; text?: unknown } | null;
      if (!data || data.__wecodePreviewToken !== previewToken) return;
      const level = data.level;
      if (level !== 'log' && level !== 'info' && level !== 'warn' && level !== 'error' && level !== 'clear') return;
      onPreviewConsoleRef.current?.({
        level,
        text: typeof data.text === 'string' ? data.text : String(data.text ?? ''),
      });
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [previewToken]);

  const diagCount = result?.diagnostics?.length ?? 0;
  const hasHtmlPreview =
    result?.mode === 'preview' &&
    (result.language === 'html' || result.language === 'css') &&
    Boolean(result.previewHtml);

  return (
    <section className="flex h-full flex-col border-t border-slate-200 bg-white dark:border-[#1E2532] dark:bg-[#0F131A]">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-3 dark:border-[#1E2532]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('output')}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === 'output'
                ? 'bg-slate-200/80 text-slate-900 dark:bg-white/10 dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            Output
          </button>
          <button
            type="button"
            onClick={() => setTab('preview')}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === 'preview'
                ? 'bg-slate-200/80 text-slate-900 dark:bg-white/10 dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            Preview
          </button>
          <button
            type="button"
            onClick={() => setTab('diagnostics')}
            className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === 'diagnostics'
                ? 'bg-slate-200/80 text-slate-900 dark:bg-white/10 dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <AlertCircle className="h-3.5 w-3.5" />
            <span>Diagnostics</span>
            {diagCount > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-amber-600 dark:text-amber-400">
                {diagCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {running && onStop && (
            <button
              type="button"
              onClick={onStop}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-500/10 dark:text-red-400 whitespace-nowrap shrink-0"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </button>
          )}

          {result && !running && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums font-mono">
              {result.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 text-red-500" />
              )}
              <span>{result.mode}</span>
              <span aria-hidden="true">·</span>
              <span>{result.durationMs}ms</span>
              <span aria-hidden="true">·</span>
              <span>exit {result.exitCode}</span>
            </span>
          )}

          {result && !result.ok && !running && (
            <button
              type="button"
              onClick={() => onAskAiDebug(result.stderr || result.summary || 'Fix the execution error.')}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-blue-600 hover:bg-blue-500/10 dark:text-blue-400 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3 w-3" />
              Debug with AI
            </button>
          )}

          <button
            type="button"
            onClick={onClear}
            title="Clear output"
            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Hide panel"
            className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-3">
        {running ? (
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono">
            <Play className="h-3.5 w-3.5 text-blue-500 animate-pulse" />
            <span>{runningMessage || 'Running code in isolated browser sandbox...'}</span>
          </div>
        ) : tab === 'output' ? (
          !result ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click <span className="font-medium text-slate-700 dark:text-slate-200">Run</span> to execute JavaScript, TypeScript, or Python (Pyodide WebAssembly) in an isolated browser worker, preview HTML/CSS/Markdown in a sandboxed iframe, or validate JSON.
            </p>
          ) : (
            <div className="space-y-2.5 font-mono text-xs leading-relaxed">
              {result.summary && (
                <div className={`text-[11px] font-sans font-medium ${result.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                  {result.summary}
                </div>
              )}
              {result.stdout && (
                <pre className="whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">
                  {result.stdout}
                </pre>
              )}
              {result.returnValue && (
                <div className="pt-2 border-t border-slate-200 dark:border-[#1E2532]">
                  <span className="text-[10px] font-sans font-medium text-slate-400 block mb-1">Return value</span>
                  <pre className="whitespace-pre-wrap break-words text-blue-600 dark:text-blue-300">
                    {result.returnValue}
                  </pre>
                </div>
              )}
              {result.stderr && (
                <pre className="whitespace-pre-wrap break-words rounded-lg border border-red-500/20 bg-red-500/5 p-2.5 text-red-600 dark:text-red-400">
                  {result.stderr}
                </pre>
              )}
              {!result.stdout && !result.stderr && !result.returnValue && (
                <p className="text-slate-500 dark:text-slate-400">
                  {result.mode === 'preview'
                    ? 'Preview is active. Console output and errors from the sandboxed frame will appear here.'
                    : 'Execution completed with no output.'}
                </p>
              )}
            </div>
          )
        ) : tab === 'preview' ? (
          hasHtmlPreview && result?.previewHtml ? (
            <iframe
              ref={iframeRef}
              key={previewRunKey}
              title={result.language === 'css' ? 'CSS Sandbox Preview' : 'HTML Sandbox Preview'}
              sandbox="allow-scripts"
              srcDoc={result.previewHtml}
              className="h-full min-h-[180px] w-full rounded-lg border border-slate-200 bg-white dark:border-[#273041]"
            />
          ) : result?.language === 'markdown' && markdownSource !== undefined ? (
            <div className="wecode-prose text-slate-800 dark:text-slate-200 max-w-3xl">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{markdownSource}</ReactMarkdown>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Open an <span className="font-mono">.html</span>, <span className="font-mono">.css</span>, or <span className="font-mono">.md</span> file and click Run to render a live sandboxed preview here.
            </p>
          )
        ) : !result?.diagnostics || result.diagnostics.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">No syntax errors or warnings reported.</p>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-[#1E2532]">
            {result.diagnostics.map((diag, idx) => (
              <li
                key={idx}
                className="flex items-start justify-between gap-3 py-2 text-xs"
              >
                <div className="flex items-start gap-2 min-w-0">
                  {diag.severity === 'error' ? (
                    <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500 mt-0.5" />
                  )}
                  <span className="text-slate-700 dark:text-slate-300">{diag.message}</span>
                </div>
                {diag.line && (
                  <button
                    type="button"
                    onClick={() => onJumpToLine(diag.line!)}
                    className="shrink-0 font-mono text-[11px] tabular-nums text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Line {diag.line}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
