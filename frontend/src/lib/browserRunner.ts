import * as monaco from 'monaco-editor';
import type { ExecutionResult, SupportedLanguage } from '../shared/types';

export interface WorkspaceSourceFile {
  path: string;
  name: string;
  content: string;
}

export interface BrowserRunRequest {
  code: string;
  language: SupportedLanguage;
  fileName: string;
  workspaceFiles?: WorkspaceSourceFile[];
  onStatus?: (message: string) => void;
}

export interface BrowserRunOutput {
  result: ExecutionResult;
  previewToken?: string;
}

const PYODIDE_VERSION = 'v0.26.4';
const PYODIDE_CDN_BASE = `https://cdn.jsdelivr.net/pyodide/${PYODIDE_VERSION}/full/`;
const JS_TIMEOUT_MS = 5000;
const PY_EXEC_TIMEOUT_MS = 15000;
const PY_LOAD_TIMEOUT_MS = 45000;
const MAX_OUTPUT_CHARS = 64 * 1024;

type DiagnosticsList = NonNullable<ExecutionResult['diagnostics']>;

// Languages handled completely client-side in sandboxed iframe / Web Worker / Pyodide WASM
export function canRunInBrowser(language: SupportedLanguage): boolean {
  return (
    language === 'html' ||
    language === 'css' ||
    language === 'javascript' ||
    language === 'typescript' ||
    language === 'python' ||
    language === 'json' ||
    language === 'markdown'
  );
}

// Active cancellation hooks so Stop kills runaway Web Workers or Pyodide loops immediately
let activeCancelFn: (() => void) | null = null;

export function abortActiveExecution(): void {
  if (activeCancelFn) {
    const cancel = activeCancelFn;
    activeCancelFn = null;
    cancel();
  }
}

// Shared JS Web Worker source (no DOM, no localStorage, no cookies, safe serialization)
const JS_WORKER_SOURCE = `
function formatArg(val, seen) {
  if (val === undefined) return 'undefined';
  if (val === null) return 'null';
  if (typeof val === 'string') return val;
  if (typeof val === 'symbol') return val.toString();
  if (typeof val === 'bigint') return val.toString() + 'n';
  if (typeof val === 'function') return '[Function: ' + (val.name || 'anonymous') + ']';
  if (val instanceof Error) return val.stack || (val.name + ': ' + val.message);
  if (typeof val !== 'object') return String(val);

  if (!seen) seen = new WeakSet();
  if (seen.has(val)) return '[Circular]';
  seen.add(val);

  if (val instanceof Date) return val.toISOString();
  if (val instanceof RegExp) return val.toString();
  if (val instanceof Map) {
    const entries = [];
    for (const [k, v] of val.entries()) {
      entries.push(formatArg(k, seen) + ' => ' + formatArg(v, seen));
    }
    return 'Map(' + val.size + ') { ' + entries.join(', ') + ' }';
  }
  if (val instanceof Set) {
    const items = [];
    for (const v of val.values()) items.push(formatArg(v, seen));
    return 'Set(' + val.size + ') { ' + items.join(', ') + ' }';
  }
  if (Array.isArray(val)) {
    return '[' + val.map((item) => formatArg(item, seen)).join(', ') + ']';
  }
  try {
    return JSON.stringify(val, (_k, v) => {
      if (typeof v === 'bigint') return v.toString() + 'n';
      if (typeof v === 'object' && v !== null) {
        if (seen.has(v)) return '[Circular]';
      }
      return v;
    }, 2);
  } catch {
    return Object.prototype.toString.call(val);
  }
}

function extractLine(err) {
  if (!err || typeof err.stack !== 'string') return undefined;
  const match = err.stack.match(/<anonymous>:(\\d+):(\\d+)/) || err.stack.match(/eval.*:(\\d+):(\\d+)/);
  if (!match) return undefined;
  const rawLine = Number(match[1]);
  if (!Number.isFinite(rawLine) || rawLine <= 3) return undefined;
  return rawLine - 3;
}

self.onmessage = async (event) => {
  const { code, maxChars } = event.data || {};
  let stdout = '';
  let stderr = '';
  let truncated = false;

  const append = (target, text) => {
    const next = text + '\\n';
    if (target === 'out') {
      if (stdout.length + next.length > maxChars) {
        if (!truncated) {
          stdout += next.slice(0, Math.max(0, maxChars - stdout.length)) + '\\n[Output truncated at 64 KB]\\n';
          truncated = true;
        }
      } else {
        stdout += next;
      }
    } else {
      if (stderr.length + next.length > maxChars) {
        if (!truncated) {
          stderr += next.slice(0, Math.max(0, maxChars - stderr.length)) + '\\n[Error output truncated at 64 KB]\\n';
          truncated = true;
        }
      } else {
        stderr += next;
      }
    }
  };

  const sandboxConsole = {
    log: (...args) => append('out', args.map((a) => formatArg(a)).join(' ')),
    info: (...args) => append('out', args.map((a) => formatArg(a)).join(' ')),
    debug: (...args) => append('out', args.map((a) => formatArg(a)).join(' ')),
    warn: (...args) => append('err', '[warn] ' + args.map((a) => formatArg(a)).join(' ')),
    error: (...args) => append('err', args.map((a) => formatArg(a)).join(' ')),
    table: (data) => append('out', formatArg(data)),
    clear: () => { stdout = ''; },
    assert: (cond, ...args) => {
      if (!cond) append('err', 'Assertion failed: ' + args.map((a) => formatArg(a)).join(' '));
    },
  };

  // Override global console safely inside worker
  self.console = sandboxConsole;

  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction('console', '"use strict";\\n' + code + '\\n');
    const ret = await fn(sandboxConsole);
    self.postMessage({
      done: true,
      ok: true,
      stdout: stdout.trimEnd(),
      stderr: stderr.trimEnd(),
      returnValue: ret === undefined ? undefined : formatArg(ret),
    });
  } catch (err) {
    const msg = err instanceof Error ? (err.name + ': ' + err.message) : String(err);
    const line = err instanceof Error ? extractLine(err) : undefined;
    append('err', msg);
    self.postMessage({
      done: true,
      ok: false,
      stdout: stdout.trimEnd(),
      stderr: stderr.trimEnd(),
      errorMessage: msg,
      line,
    });
  }
};
`;

// Dedicated Pyodide WebAssembly Worker source (stays warm between Python runs)
const PYODIDE_WORKER_SOURCE = `
let pyodide = null;
let loadPromise = null;
let currentStdout = '';
let currentStderr = '';
let maxChars = ${MAX_OUTPUT_CHARS};
let truncated = false;

function append(target, text) {
  const chunk = String(text ?? '');
  if (!chunk) return;
  if (target === 'out') {
    if (currentStdout.length + chunk.length > maxChars) {
      if (!truncated) {
        currentStdout += chunk.slice(0, Math.max(0, maxChars - currentStdout.length)) + '\\n[Output truncated at 64 KB]\\n';
        truncated = true;
      }
    } else {
      currentStdout += chunk;
    }
  } else {
    if (currentStderr.length + chunk.length > maxChars) {
      if (!truncated) {
        currentStderr += chunk.slice(0, Math.max(0, maxChars - currentStderr.length)) + '\\n[Error output truncated at 64 KB]\\n';
        truncated = true;
      }
    } else {
      currentStderr += chunk;
    }
  }
}

async function ensurePyodide(cdnBase) {
  if (pyodide) return pyodide;
  if (!loadPromise) {
    loadPromise = (async () => {
      self.postMessage({ type: 'status', message: 'Loading Python runtime (Pyodide WebAssembly)...' });
      importScripts(cdnBase + 'pyodide.js');
      const instance = await self.loadPyodide({ indexURL: cdnBase });
      instance.setStdout({ batched: (line) => append('out', line + '\\n') });
      instance.setStderr({ batched: (line) => append('err', line + '\\n') });
      // Gracefully fail input() calls instead of blocking forever
      instance.runPython(\`
import builtins
def _wecode_disabled_input(prompt=""):
    raise RuntimeError("Interactive input() is not supported in the browser console. Pass test values directly in code.")
builtins.input = _wecode_disabled_input
\`);
      pyodide = instance;
      return instance;
    })();
  }
  return loadPromise;
}

function extractPythonLine(errText) {
  if (!errText) return undefined;
  const execMatches = [...errText.matchAll(/File "<exec>", line (\\d+)/g)];
  if (execMatches.length > 0) {
    return Number(execMatches[execMatches.length - 1][1]);
  }
  const anyMatch = errText.match(/line (\\d+)/);
  return anyMatch ? Number(anyMatch[1]) : undefined;
}

self.onmessage = async (event) => {
  const { id, code, cdnBase, limit } = event.data || {};
  maxChars = limit || ${MAX_OUTPUT_CHARS};
  currentStdout = '';
  currentStderr = '';
  truncated = false;

  try {
    const py = await ensurePyodide(cdnBase);
    self.postMessage({ type: 'status', id, message: 'Running Python in WebAssembly...' });
    try {
      await py.loadPackagesFromImports(code);
    } catch {
      // Proceed even if optional package import fails so Python prints the real ImportError
    }
    const result = await py.runPythonAsync(code);
    let returnValue = undefined;
    if (result !== undefined && result !== null) {
      try {
        returnValue = String(result);
        if (typeof result.destroy === 'function') result.destroy();
      } catch {
        returnValue = undefined;
      }
    }
    self.postMessage({
      type: 'done',
      id,
      ok: true,
      stdout: currentStdout.trimEnd(),
      stderr: currentStderr.trimEnd(),
      returnValue,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    append('err', (currentStderr && !currentStderr.endsWith('\\n') ? '\\n' : '') + message);
    self.postMessage({
      type: 'done',
      id,
      ok: false,
      stdout: currentStdout.trimEnd(),
      stderr: currentStderr.trimEnd(),
      errorMessage: message.split('\\n').filter(Boolean).pop() || message,
      line: extractPythonLine(message),
    });
  }
};
`;

let pyWorker: Worker | null = null;
let pyWorkerUrl: string | null = null;
let pyRunCounter = 0;

function terminatePyWorker(): void {
  if (pyWorker) {
    pyWorker.terminate();
    pyWorker = null;
  }
  if (pyWorkerUrl) {
    URL.revokeObjectURL(pyWorkerUrl);
    pyWorkerUrl = null;
  }
}

function stripExportKeywords(jsCode: string): string {
  return jsCode
    // Remove TypeScript CommonJS wrapper emitted by default in some configs
    .replace(/^\s*Object\.defineProperty\(exports,\s*"__esModule",\s*\{\s*value:\s*true\s*\}\);\s*$/gm, '')
    .replace(/^\s*exports\.[A-Za-z_$][\w$]*\s*=\s*void 0;\s*$/gm, '')
    .replace(/^\s*export\s+default\s+/gm, 'const __wecode_default_export__ = ')
    .replace(/^\s*export\s+(?=(?:async\s+)?function\b|class\b|const\b|let\b|var\b)/gm, '')
    .replace(/^\s*export\s+\{[^}]*\};?\s*$/gm, '');
}

async function transpileTypeScript(code: string): Promise<{ js: string; diagnostics: DiagnosticsList }> {
  const uri = monaco.Uri.parse(`inmemory://wecode-exec/run-${Date.now()}.ts`);
  const model = monaco.editor.createModel(code, 'typescript', uri);
  try {
    const getWorker = await monaco.typescript.getTypeScriptWorker();
    const client = await getWorker(uri);
    const [emit, syntactic] = await Promise.all([
      client.getEmitOutput(uri.toString()),
      client.getSyntacticDiagnostics(uri.toString()),
    ]);

    const diagnostics: DiagnosticsList = (syntactic || []).map((d) => {
      const msg = typeof d.messageText === 'string' ? d.messageText : d.messageText.messageText;
      const line = typeof d.start === 'number' ? model.getPositionAt(d.start).lineNumber : undefined;
      return {
        line,
        severity: 'error',
        message: msg,
      };
    });

    const jsOutput = emit.outputFiles?.[0]?.text;
    if (typeof jsOutput === 'string') {
      return { js: stripExportKeywords(jsOutput), diagnostics };
    }
    return { js: stripExportKeywords(code), diagnostics };
  } catch {
    return { js: stripExportKeywords(code), diagnostics: [] };
  } finally {
    model.dispose();
  }
}

async function runJsWorker(
  code: string,
  language: 'javascript' | 'typescript',
  diagnostics: DiagnosticsList = [],
): Promise<BrowserRunOutput> {
  const start = performance.now();

  if (diagnostics.length > 0) {
    return {
      result: {
        ok: false,
        mode: 'sandbox',
        language,
        stdout: '',
        stderr: diagnostics.map((d) => (d.line ? `Line ${d.line}: ${d.message}` : d.message)).join('\n'),
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 1,
        diagnostics,
        summary: 'Syntax error before execution',
      },
    };
  }

  const blob = new Blob([JS_WORKER_SOURCE], { type: 'application/javascript' });
  const workerUrl = URL.createObjectURL(blob);
  const worker = new Worker(workerUrl);

  return new Promise<BrowserRunOutput>((resolve) => {
    let settled = false;

    const finish = (result: ExecutionResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (activeCancelFn === cancel) activeCancelFn = null;
      worker.terminate();
      URL.revokeObjectURL(workerUrl);
      resolve({ result });
    };

    const cancel = () => {
      finish({
        ok: false,
        mode: 'sandbox',
        language,
        stdout: '',
        stderr: 'Execution stopped by user.',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 130,
        diagnostics: [],
        summary: 'Stopped',
      });
    };

    activeCancelFn = cancel;

    const timer = setTimeout(() => {
      finish({
        ok: false,
        mode: 'sandbox',
        language,
        stdout: '',
        stderr: `Execution timed out after ${JS_TIMEOUT_MS / 1000} seconds (possible infinite loop).`,
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 124,
        diagnostics: [],
        summary: 'Timed out',
      });
    }, JS_TIMEOUT_MS);

    worker.onmessage = (event) => {
      const data = event.data as {
        done?: boolean;
        ok?: boolean;
        stdout?: string;
        stderr?: string;
        returnValue?: string;
        errorMessage?: string;
        line?: number;
      };
      if (!data?.done) return;
      const errDiag: DiagnosticsList =
        !data.ok && data.errorMessage
          ? [{ line: data.line, severity: 'error', message: data.errorMessage }]
          : [];
      finish({
        ok: Boolean(data.ok),
        mode: 'sandbox',
        language,
        stdout: data.stdout ?? '',
        stderr: data.stderr ?? '',
        returnValue: data.returnValue,
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: data.ok ? 0 : 1,
        diagnostics: errDiag,
        summary: data.ok
          ? `Executed ${language === 'typescript' ? 'TypeScript' : 'JavaScript'} in isolated Web Worker`
          : 'Runtime error',
      });
    };

    worker.onerror = (err) => {
      finish({
        ok: false,
        mode: 'sandbox',
        language,
        stdout: '',
        stderr: err.message || 'Worker execution failed.',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 1,
        diagnostics: [{ severity: 'error', message: err.message || 'Worker execution failed.' }],
        summary: 'Worker error',
      });
    };

    worker.postMessage({ code, maxChars: MAX_OUTPUT_CHARS });
  });
}

async function runPythonInPyodide(
  code: string,
  onStatus?: (message: string) => void,
): Promise<BrowserRunOutput> {
  const start = performance.now();
  const runId = ++pyRunCounter;

  if (!pyWorker) {
    const blob = new Blob([PYODIDE_WORKER_SOURCE], { type: 'application/javascript' });
    pyWorkerUrl = URL.createObjectURL(blob);
    pyWorker = new Worker(pyWorkerUrl);
    onStatus?.('Loading Python runtime (Pyodide WebAssembly)...');
  } else {
    onStatus?.('Running Python in WebAssembly...');
  }

  const worker = pyWorker;

  return new Promise<BrowserRunOutput>((resolve) => {
    let settled = false;
    let execTimer: ReturnType<typeof setTimeout> | null = null;

    const loadTimer = setTimeout(() => {
      terminatePyWorker();
      finish({
        ok: false,
        mode: 'sandbox',
        language: 'python',
        stdout: '',
        stderr: 'Timed out loading Pyodide WebAssembly runtime. Check your network connection and retry.',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 124,
        diagnostics: [],
        summary: 'Pyodide load timed out',
      });
    }, PY_LOAD_TIMEOUT_MS);

    const startExecTimer = () => {
      clearTimeout(loadTimer);
      if (execTimer) return;
      execTimer = setTimeout(() => {
        terminatePyWorker();
        finish({
          ok: false,
          mode: 'sandbox',
          language: 'python',
          stdout: '',
          stderr: `Execution timed out after ${PY_EXEC_TIMEOUT_MS / 1000} seconds (possible infinite loop).`,
          durationMs: Math.max(0, Math.round(performance.now() - start)),
          exitCode: 124,
          diagnostics: [],
          summary: 'Timed out',
        });
      }, PY_EXEC_TIMEOUT_MS);
    };

    const cleanup = () => {
      clearTimeout(loadTimer);
      if (execTimer) clearTimeout(execTimer);
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      if (activeCancelFn === cancel) activeCancelFn = null;
    };

    const finish = (result: ExecutionResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ result });
    };

    const cancel = () => {
      terminatePyWorker();
      finish({
        ok: false,
        mode: 'sandbox',
        language: 'python',
        stdout: '',
        stderr: 'Execution stopped by user.',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 130,
        diagnostics: [],
        summary: 'Stopped',
      });
    };

    const handleMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: 'status' | 'done';
        id?: number;
        message?: string;
        ok?: boolean;
        stdout?: string;
        stderr?: string;
        returnValue?: string;
        errorMessage?: string;
        line?: number;
      };
      if (data?.type === 'status') {
        if (data.message) onStatus?.(data.message);
        if (data.id === runId) startExecTimer();
        return;
      }
      if (data?.type === 'done' && data.id === runId) {
        const diagnostics: DiagnosticsList =
          !data.ok && data.errorMessage
            ? [{ line: data.line, severity: 'error', message: data.errorMessage }]
            : [];
        finish({
          ok: Boolean(data.ok),
          mode: 'sandbox',
          language: 'python',
          stdout: data.stdout ?? '',
          stderr: data.stderr ?? '',
          returnValue: data.returnValue,
          durationMs: Math.max(0, Math.round(performance.now() - start)),
          exitCode: data.ok ? 0 : 1,
          diagnostics,
          summary: data.ok ? 'Executed Python via Pyodide (WebAssembly)' : 'Python error',
        });
      }
    };

    const handleError = (err: ErrorEvent) => {
      terminatePyWorker();
      finish({
        ok: false,
        mode: 'sandbox',
        language: 'python',
        stdout: '',
        stderr: err.message || 'Pyodide worker failed.',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 1,
        diagnostics: [{ severity: 'error', message: err.message || 'Pyodide worker failed.' }],
        summary: 'Runtime error',
      });
    };

    activeCancelFn = cancel;
    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);
    worker.postMessage({
      id: runId,
      code,
      cdnBase: PYODIDE_CDN_BASE,
      limit: MAX_OUTPUT_CHARS,
    });
  });
}

function buildPreviewBridgeScript(token: string): string {
  const safeToken = JSON.stringify(token);
  return `<script>
(function () {
  var TOKEN = ${safeToken};
  function fmt(v) {
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    if (typeof v === 'string') return v;
    if (v instanceof Error) return v.stack || (v.name + ': ' + v.message);
    try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); }
  }
  function send(level, args) {
    try {
      window.parent.postMessage({
        __wecodePreviewToken: TOKEN,
        level: level,
        text: Array.prototype.map.call(args, fmt).join(' ')
      }, '*');
    } catch (e) {}
  }
  ['log', 'info', 'warn', 'error'].forEach(function (lvl) {
    var orig = console[lvl];
    console[lvl] = function () {
      send(lvl, arguments);
      if (orig) try { orig.apply(console, arguments); } catch (e) {}
    };
  });
  window.addEventListener('error', function (ev) {
    send('error', [ev.message + (ev.lineno ? ' (line ' + ev.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function (ev) {
    send('error', ['Unhandled rejection: ' + fmt(ev.reason)]);
  });
})();
</script>`;
}

function findRelativeWorkspaceFile(ref: string, files: WorkspaceSourceFile[]): WorkspaceSourceFile | null {
  const clean = ref.trim().split(/[?#]/)[0];
  if (!clean || /^(https?:)?\/\//i.test(clean) || clean.startsWith('data:')) return null;
  const normalized = clean.replace(/^\.?\//, '').toLowerCase();
  const baseName = normalized.split('/').pop() ?? normalized;

  return (
    files.find((f) => f.path.toLowerCase() === normalized) ??
    files.find((f) => f.name.toLowerCase() === baseName) ??
    null
  );
}

function buildHtmlPreviewDoc(html: string, files: WorkspaceSourceFile[], token: string): string {
  let doc = html;

  // Inline referenced relative CSS files from workspace
  doc = doc.replace(
    /<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi,
    (match, href: string) => {
      if (!/rel=["']stylesheet["']/i.test(match)) return match;
      const target = findRelativeWorkspaceFile(href, files);
      if (!target) return match;
      return `<style data-source="${target.name.replace(/"/g, '')}">\n${target.content.replace(/<\/style/gi, '<\\/style')}\n</style>`;
    },
  );

  // Inline referenced relative JS files from workspace
  doc = doc.replace(
    /<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (match, src: string) => {
      const target = findRelativeWorkspaceFile(src, files);
      if (!target) return match;
      return `<script data-source="${target.name.replace(/"/g, '')}">\n${target.content.replace(/<\/script/gi, '<\\/script')}\n</script>`;
    },
  );

  const bridge = buildPreviewBridgeScript(token);
  if (/<head[^>]*>/i.test(doc)) {
    return doc.replace(/<head[^>]*>/i, (m) => `${m}\n${bridge}`);
  }
  if (/<html[^>]*>/i.test(doc)) {
    return doc.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${bridge}</head>`);
  }
  return `<!doctype html><html><head><meta charset="UTF-8" />${bridge}</head><body>${doc}</body></html>`;
}

function buildCssPreviewDoc(css: string, fileName: string, token: string): { html: string; diagnostics: DiagnosticsList } {
  let balance = 0;
  for (const ch of css) {
    if (ch === '{') balance++;
    else if (ch === '}') balance--;
  }
  const diagnostics: DiagnosticsList =
    balance !== 0
      ? [{ severity: 'warning', message: `Unbalanced braces detected (${balance > 0 ? 'missing }' : 'extra }'}).` }]
      : [];

  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  const safeName = fileName.replace(/[<>&"']/g, '');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
${buildPreviewBridgeScript(token)}
<style>${safeCss}</style>
</head>
<body>
  <main style="font-family: system-ui, sans-serif; padding: 16px;">
    <h1>CSS Preview (${safeName})</h1>
    <p>Sample paragraph styled with your stylesheet.</p>
    <div class="card container box">
      <h2>Card Heading</h2>
      <p>Use selectors like <code>h1</code>, <code>p</code>, <code>button</code>, <code>.card</code>, or <code>.btn</code> to see live styles.</p>
      <button class="btn" type="button">Sample Button</button>
    </div>
    <ul>
      <li>First item</li>
      <li>Second item</li>
    </ul>
  </main>
</body>
</html>`;
  return { html, diagnostics };
}

function validateJsonInBrowser(code: string): BrowserRunOutput {
  const start = performance.now();
  try {
    JSON.parse(code);
    return {
      result: {
        ok: true,
        mode: 'validate',
        language: 'json',
        stdout: 'Valid JSON document.',
        stderr: '',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 0,
        diagnostics: [],
        summary: 'Valid JSON',
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON';
    let line: number | undefined;
    const posMatch = message.match(/position\s+(\d+)/i);
    if (posMatch) {
      const idx = Math.min(code.length, Number(posMatch[1]));
      line = code.slice(0, idx).split('\n').length;
    } else {
      const lineMatch = message.match(/line\s+(\d+)/i);
      if (lineMatch) line = Number(lineMatch[1]);
    }
    return {
      result: {
        ok: false,
        mode: 'validate',
        language: 'json',
        stdout: '',
        stderr: message,
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 1,
        diagnostics: [{ line, severity: 'error', message }],
        summary: 'Invalid JSON',
      },
    };
  }
}

export async function runInBrowser(req: BrowserRunRequest): Promise<BrowserRunOutput | null> {
  const { code, language, fileName, workspaceFiles = [], onStatus } = req;
  if (!canRunInBrowser(language)) return null;

  if (language === 'html') {
    const start = performance.now();
    const token = crypto.randomUUID();
    const previewHtml = buildHtmlPreviewDoc(code, workspaceFiles, token);
    return {
      previewToken: token,
      result: {
        ok: true,
        mode: 'preview',
        language: 'html',
        stdout: '',
        stderr: '',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 0,
        previewHtml,
        diagnostics: [],
        summary: 'Sandboxed HTML preview ready',
      },
    };
  }

  if (language === 'css') {
    const start = performance.now();
    const token = crypto.randomUUID();
    const { html, diagnostics } = buildCssPreviewDoc(code, fileName, token);
    return {
      previewToken: token,
      result: {
        ok: true,
        mode: 'preview',
        language: 'css',
        stdout: '',
        stderr: '',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
        exitCode: 0,
        previewHtml: html,
        diagnostics,
        summary: 'Sandboxed CSS preview ready',
      },
    };
  }

  if (language === 'markdown') {
    return {
      result: {
        ok: true,
        mode: 'preview',
        language: 'markdown',
        stdout: '',
        stderr: '',
        durationMs: 0,
        exitCode: 0,
        diagnostics: [],
        summary: 'Markdown preview ready',
      },
    };
  }

  if (language === 'json') {
    return validateJsonInBrowser(code);
  }

  if (language === 'javascript') {
    onStatus?.('Running JavaScript in isolated Web Worker...');
    return runJsWorker(stripExportKeywords(code), 'javascript');
  }

  if (language === 'typescript') {
    onStatus?.('Transpiling TypeScript in browser...');
    const { js, diagnostics } = await transpileTypeScript(code);
    if (diagnostics.length === 0) {
      onStatus?.('Running TypeScript in isolated Web Worker...');
    }
    return runJsWorker(js, 'typescript', diagnostics);
  }

  if (language === 'python') {
    return runPythonInPyodide(code, onStatus);
  }

  return null;
}
