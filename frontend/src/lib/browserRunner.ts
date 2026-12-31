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
  stdin?: string;
  args?: string[];
  workspaceFiles?: WorkspaceSourceFile[];
  onStatus?: (message: string) => void;
  onOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
  onWaitingForInput?: (prompt: string) => void;
}

export interface BrowserRunOutput {
  result: ExecutionResult;
  previewToken?: string;
}

export interface InputSubmission {
  line: string;
  eof?: boolean;
}

const PYODIDE_VERSION = 'v0.26.4';
const PYODIDE_CDN_BASE = `https://cdn.jsdelivr.net/pyodide/${PYODIDE_VERSION}/full/`;
const JS_TIMEOUT_MS = 5000;
const PY_EXEC_TIMEOUT_MS = 15000;
const PY_LOAD_TIMEOUT_MS = 45000;
const INPUT_WAIT_TIMEOUT_MS = 60000;
const MAX_INTERACTIVE_PROMPTS = 50;
const MAX_OUTPUT_CHARS = 64 * 1024;
const STDIN_EXHAUSTED_PREFIX = '__WECODE_STDIN_WAIT__:';

type DiagnosticsList = NonNullable<ExecutionResult['diagnostics']>;

// Parse shell-like space-separated command-line arguments safely (no shell evaluation)
export function parseCommandArgs(raw: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;
  let hasToken = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaping) {
      current += ch;
      escaping = false;
      hasToken = true;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaping = true;
      hasToken = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (hasToken) {
    args.push(current);
  }
  return args;
}

function splitStdinLines(stdin?: string): string[] {
  if (!stdin) return [];
  const normalized = stdin.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  // Avoid creating a phantom empty line for a trailing newline
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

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

// Active cancellation and interactive input hooks
let activeCancelFn: (() => void) | null = null;
let activeInputFn: ((submission: InputSubmission) => boolean) | null = null;

export function abortActiveExecution(): void {
  activeInputFn = null;
  if (activeCancelFn) {
    const cancel = activeCancelFn;
    activeCancelFn = null;
    cancel();
  }
}

export function sendExecutionInput(line: string): boolean {
  if (!activeInputFn) return false;
  return activeInputFn({ line, eof: false });
}

export function sendExecutionEof(): boolean {
  if (!activeInputFn) return false;
  return activeInputFn({ line: '', eof: true });
}

// Shared JS Web Worker source (no DOM, no localStorage, no cookies, safe serialization + stdin/argv)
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

let pendingInputResolver = null;

self.onmessage = async (event) => {
  const data = event.data || {};
  if (data.type === 'input_response') {
    if (pendingInputResolver) {
      const resolve = pendingInputResolver;
      pendingInputResolver = null;
      resolve({ line: data.line ?? '', eof: Boolean(data.eof) });
    }
    return;
  }

  const { code, maxChars, fileName, stdinLines = [], eofAfterQueue = false, args = [] } = data;
  let stdout = '';
  let stderr = '';
  let truncated = false;
  const inputQueue = Array.isArray(stdinLines) ? [...stdinLines] : [];
  let eofReached = Boolean(eofAfterQueue);

  const appendRaw = (target, text) => {
    const chunk = String(text ?? '');
    if (!chunk) return;
    if (target === 'out') {
      if (stdout.length + chunk.length > maxChars) {
        if (!truncated) {
          stdout += chunk.slice(0, Math.max(0, maxChars - stdout.length)) + '\\n[Output truncated at 64 KB]\\n';
          truncated = true;
        }
      } else {
        stdout += chunk;
      }
      self.postMessage({ type: 'output', stream: 'stdout', text: stdout });
    } else {
      if (stderr.length + chunk.length > maxChars) {
        if (!truncated) {
          stderr += chunk.slice(0, Math.max(0, maxChars - stderr.length)) + '\\n[Error output truncated at 64 KB]\\n';
          truncated = true;
        }
      } else {
        stderr += chunk;
      }
      self.postMessage({ type: 'output', stream: 'stderr', text: stderr });
    }
  };

  const append = (target, text) => appendRaw(target, text + '\\n');

  const sandboxConsole = {
    log: (...items) => append('out', items.map((a) => formatArg(a)).join(' ')),
    info: (...items) => append('out', items.map((a) => formatArg(a)).join(' ')),
    debug: (...items) => append('out', items.map((a) => formatArg(a)).join(' ')),
    warn: (...items) => append('err', '[warn] ' + items.map((a) => formatArg(a)).join(' ')),
    error: (...items) => append('err', items.map((a) => formatArg(a)).join(' ')),
    table: (tableData) => append('out', formatArg(tableData)),
    clear: () => {
      stdout = '';
      self.postMessage({ type: 'output', stream: 'stdout', text: '' });
    },
    assert: (cond, ...items) => {
      if (!cond) append('err', 'Assertion failed: ' + items.map((a) => formatArg(a)).join(' '));
    },
  };

  const readLineSync = (message) => {
    const promptText = message === undefined || message === null ? '' : String(message);
    if (inputQueue.length > 0) {
      const val = String(inputQueue.shift());
      if (promptText) {
        append('out', promptText + val);
      }
      return val;
    }
    if (eofReached) {
      if (promptText) appendRaw('out', promptText);
      return null;
    }
    if (promptText) appendRaw('out', promptText);
    const err = new Error(${JSON.stringify(STDIN_EXHAUSTED_PREFIX)} + promptText);
    err.name = 'WeCodeStdinWait';
    throw err;
  };

  const readLineAsync = async (message) => {
    const promptText = message === undefined || message === null ? '' : String(message);
    if (inputQueue.length > 0) {
      const val = String(inputQueue.shift());
      if (promptText) append('out', promptText + val);
      return val;
    }
    if (eofReached) {
      if (promptText) appendRaw('out', promptText);
      return null;
    }
    if (promptText) appendRaw('out', promptText);
    self.postMessage({ type: 'input_request', prompt: promptText });
    const resp = await new Promise((resolve) => {
      pendingInputResolver = resolve;
    });
    if (resp.eof) {
      eofReached = true;
      return null;
    }
    append('out', resp.line);
    return resp.line;
  };

  const safeArgs = Array.isArray(args) ? args.map((a) => String(a)) : [];
  const fullArgv = ['node', String(fileName || 'index.js'), ...safeArgs];
  self.console = sandboxConsole;
  self.argv = safeArgs;
  self.stdin = inputQueue.join('\\n');
  self.stdinLines = [...inputQueue];
  self.readLine = readLineSync;
  self.readLineAsync = readLineAsync;
  self.prompt = readLineSync;
  self.process = {
    argv: fullArgv,
    env: {},
    stdout: { write: (chunk) => { appendRaw('out', chunk); return true; } },
    stderr: { write: (chunk) => { appendRaw('err', chunk); return true; } },
    exit: () => {
      const e = new Error('Process exited');
      e.name = 'WeCodeExit';
      throw e;
    },
  };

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
    if (err && err.name === 'WeCodeExit') {
      self.postMessage({
        done: true,
        ok: true,
        stdout: stdout.trimEnd(),
        stderr: stderr.trimEnd(),
      });
      return;
    }
    if (err && err.name === 'WeCodeStdinWait') {
      const rawMsg = String(err.message || '');
      const prefix = ${JSON.stringify(STDIN_EXHAUSTED_PREFIX)};
      const promptText = rawMsg.startsWith(prefix) ? rawMsg.slice(prefix.length) : '';
      self.postMessage({
        done: true,
        waitingForInput: true,
        prompt: promptText,
        stdout: stdout.trimEnd(),
        stderr: stderr.trimEnd(),
      });
      return;
    }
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
    self.postMessage({ type: 'output', stream: 'stdout', text: currentStdout });
  } else {
    if (currentStderr.length + chunk.length > maxChars) {
      if (!truncated) {
        currentStderr += chunk.slice(0, Math.max(0, maxChars - currentStderr.length)) + '\\n[Error output truncated at 64 KB]\\n';
        truncated = true;
      }
    } else {
      currentStderr += chunk;
    }
    self.postMessage({ type: 'output', stream: 'stderr', text: currentStderr });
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
      instance.runPython(\`
import builtins, sys

class _WeCodeStdinWait(Exception):
    def __init__(self, prompt=""):
        super().__init__(prompt)
        self.prompt = prompt

class _WeCodeStdin:
    def __init__(self):
        self._lines = []
        self._eof = False

    def configure(self, lines, eof=False):
        self._lines = [str(x) for x in lines]
        self._eof = bool(eof)

    def _next_line(self, prompt="", echo=False):
        if len(self._lines) > 0:
            val = self._lines.pop(0)
            if echo:
                sys.stdout.write(str(prompt) + val + "\\\\n")
                sys.stdout.flush()
            return val
        if self._eof:
            if prompt and echo:
                sys.stdout.write(str(prompt))
                sys.stdout.flush()
            return None
        if prompt:
            sys.stdout.write(str(prompt))
            sys.stdout.flush()
        raise _WeCodeStdinWait(str(prompt))

    def readline(self, size=-1):
        val = self._next_line("", echo=False)
        if val is None:
            return ""
        line = val + "\\\\n"
        if size is not None and size >= 0:
            return line[:size]
        return line

    def read(self, size=-1):
        if not self._eof and len(self._lines) == 0:
            raise _WeCodeStdinWait("")
        text = "\\\\n".join(self._lines) + ("\\\\n" if self._lines else "")
        self._lines = []
        if size is not None and size >= 0:
            return text[:size]
        return text

    def readlines(self, hint=-1):
        if not self._eof and len(self._lines) == 0:
            raise _WeCodeStdinWait("")
        out = [line + "\\\\n" for line in self._lines]
        self._lines = []
        return out

    def isatty(self):
        return False

    def __iter__(self):
        return self

    def __next__(self):
        line = self.readline()
        if line == "":
            raise StopIteration
        return line

_wecode_stdin = _WeCodeStdin()
sys.stdin = _wecode_stdin

def _wecode_input(prompt=""):
    val = _wecode_stdin._next_line(prompt, echo=True)
    if val is None:
        raise EOFError("EOF when reading a line")
    return val

builtins.input = _wecode_input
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
  const { id, code, cdnBase, limit, fileName, stdinLines = [], eofAfterQueue = false, args = [] } = event.data || {};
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

    py.globals.set('__wecode_exec_cfg', JSON.stringify({
      argv: [String(fileName || 'main.py'), ...(Array.isArray(args) ? args.map(String) : [])],
      stdinLines: Array.isArray(stdinLines) ? stdinLines.map(String) : [],
      eof: Boolean(eofAfterQueue),
    }));
    py.runPython(\`
import json, sys
_cfg = json.loads(__wecode_exec_cfg)
sys.argv = _cfg["argv"]
_wecode_stdin.configure(_cfg["stdinLines"], _cfg["eof"])
\`);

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
    if (message.includes('_WeCodeStdinWait')) {
      const promptMatch = message.match(/_WeCodeStdinWait:\\s*(.*)/);
      const promptText = promptMatch ? promptMatch[1].trim() : '';
      self.postMessage({
        type: 'waiting_input',
        id,
        prompt: promptText,
        stdout: currentStdout.trimEnd(),
        stderr: currentStderr.trimEnd(),
      });
      return;
    }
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

interface WorkerRunOptions {
  fileName: string;
  stdinLines: string[];
  args: string[];
  onStatus?: (message: string) => void;
  onOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
  onWaitingForInput?: (prompt: string) => void;
}

async function runJsWorker(
  code: string,
  language: 'javascript' | 'typescript',
  options: WorkerRunOptions,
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

  let stdinQueue = [...options.stdinLines];
  let eofAfterQueue = false;
  let promptCount = 0;
  let stopped = false;

  const runAttempt = (): Promise<BrowserRunOutput> => {
    const blob = new Blob([JS_WORKER_SOURCE], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(workerUrl);

    return new Promise<BrowserRunOutput>((resolve) => {
      let settled = false;
      let execTimer: ReturnType<typeof setTimeout> | null = null;
      let waitTimer: ReturnType<typeof setTimeout> | null = null;
      let waitingForAsyncInput = false;

      const clearTimers = () => {
        if (execTimer) {
          clearTimeout(execTimer);
          execTimer = null;
        }
        if (waitTimer) {
          clearTimeout(waitTimer);
          waitTimer = null;
        }
      };

      const startExecTimer = () => {
        if (waitTimer) {
          clearTimeout(waitTimer);
          waitTimer = null;
        }
        if (execTimer) clearTimeout(execTimer);
        execTimer = setTimeout(() => {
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
      };

      const startWaitTimer = (promptText: string, onExpire: () => void) => {
        if (execTimer) {
          clearTimeout(execTimer);
          execTimer = null;
        }
        if (waitTimer) clearTimeout(waitTimer);
        waitTimer = setTimeout(onExpire, INPUT_WAIT_TIMEOUT_MS);
        options.onWaitingForInput?.(promptText);
      };

      const finish = (result: ExecutionResult) => {
        if (settled) return;
        settled = true;
        clearTimers();
        if (activeCancelFn === cancel) activeCancelFn = null;
        if (activeInputFn === submitInput) activeInputFn = null;
        worker.terminate();
        URL.revokeObjectURL(workerUrl);
        resolve({ result });
      };

      const cancel = () => {
        stopped = true;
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

      let replayInputResolver: ((sub: InputSubmission) => void) | null = null;

      const submitInput = (sub: InputSubmission): boolean => {
        if (settled) return false;
        if (waitingForAsyncInput) {
          waitingForAsyncInput = false;
          options.onStatus?.(`Running ${language === 'typescript' ? 'TypeScript' : 'JavaScript'} in isolated Web Worker...`);
          startExecTimer();
          worker.postMessage({ type: 'input_response', line: sub.line, eof: Boolean(sub.eof) });
          return true;
        }
        if (replayInputResolver) {
          const r = replayInputResolver;
          replayInputResolver = null;
          r(sub);
          return true;
        }
        return false;
      };

      activeCancelFn = cancel;
      activeInputFn = submitInput;
      startExecTimer();

      worker.onmessage = (event) => {
        const data = event.data as {
          type?: 'output' | 'input_request';
          stream?: 'stdout' | 'stderr';
          text?: string;
          prompt?: string;
          done?: boolean;
          ok?: boolean;
          waitingForInput?: boolean;
          stdout?: string;
          stderr?: string;
          returnValue?: string;
          errorMessage?: string;
          line?: number;
        };

        if (data?.type === 'output' && data.stream) {
          options.onOutput?.(data.stream, data.text ?? '');
          return;
        }

        if (data?.type === 'input_request') {
          promptCount++;
          if (promptCount > MAX_INTERACTIVE_PROMPTS) {
            finish({
              ok: false,
              mode: 'sandbox',
              language,
              stdout: '',
              stderr: `Stopped after exceeding ${MAX_INTERACTIVE_PROMPTS} interactive input prompts.`,
              durationMs: Math.max(0, Math.round(performance.now() - start)),
              exitCode: 1,
              diagnostics: [],
              summary: 'Too many input prompts',
            });
            return;
          }
          waitingForAsyncInput = true;
          options.onStatus?.('Waiting for input...');
          startWaitTimer(data.prompt ?? '', () => {
            finish({
              ok: false,
              mode: 'sandbox',
              language,
              stdout: '',
              stderr: `Timed out waiting for input after ${INPUT_WAIT_TIMEOUT_MS / 1000} seconds.`,
              durationMs: Math.max(0, Math.round(performance.now() - start)),
              exitCode: 124,
              diagnostics: [],
              summary: 'Input timed out',
            });
          });
          return;
        }

        if (!data?.done) return;

        if (data.waitingForInput) {
          promptCount++;
          if (promptCount > MAX_INTERACTIVE_PROMPTS) {
            finish({
              ok: false,
              mode: 'sandbox',
              language,
              stdout: data.stdout ?? '',
              stderr: `Stopped after exceeding ${MAX_INTERACTIVE_PROMPTS} interactive input prompts.`,
              durationMs: Math.max(0, Math.round(performance.now() - start)),
              exitCode: 1,
              diagnostics: [],
              summary: 'Too many input prompts',
            });
            return;
          }

          clearTimers();
          if (data.stdout !== undefined) options.onOutput?.('stdout', data.stdout);
          if (data.stderr !== undefined) options.onOutput?.('stderr', data.stderr);
          options.onStatus?.('Waiting for input...');

          startWaitTimer(data.prompt ?? '', () => {
            finish({
              ok: false,
              mode: 'sandbox',
              language,
              stdout: data.stdout ?? '',
              stderr: `Timed out waiting for input after ${INPUT_WAIT_TIMEOUT_MS / 1000} seconds.`,
              durationMs: Math.max(0, Math.round(performance.now() - start)),
              exitCode: 124,
              diagnostics: [],
              summary: 'Input timed out',
            });
          });

          replayInputResolver = (sub) => {
            if (settled || stopped) return;
            if (sub.eof) {
              eofAfterQueue = true;
            } else {
              stdinQueue.push(sub.line);
            }
            if (activeCancelFn === cancel) activeCancelFn = null;
            if (activeInputFn === submitInput) activeInputFn = null;
            clearTimers();
            settled = true;
            worker.terminate();
            URL.revokeObjectURL(workerUrl);
            options.onStatus?.(`Running ${language === 'typescript' ? 'TypeScript' : 'JavaScript'} in isolated Web Worker...`);
            void runAttempt().then(resolve);
          };
          return;
        }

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

      worker.postMessage({
        code,
        maxChars: MAX_OUTPUT_CHARS,
        fileName: options.fileName,
        stdinLines: stdinQueue,
        eofAfterQueue,
        args: options.args,
      });
    });
  };

  return runAttempt();
}

async function runPythonInPyodide(
  code: string,
  options: WorkerRunOptions,
): Promise<BrowserRunOutput> {
  const start = performance.now();
  const stdinQueue = [...options.stdinLines];
  let eofAfterQueue = false;
  let promptCount = 0;
  let stopped = false;

  const runAttempt = (): Promise<BrowserRunOutput> => {
    const runId = ++pyRunCounter;

    if (!pyWorker) {
      const blob = new Blob([PYODIDE_WORKER_SOURCE], { type: 'application/javascript' });
      pyWorkerUrl = URL.createObjectURL(blob);
      pyWorker = new Worker(pyWorkerUrl);
      options.onStatus?.('Loading Python runtime (Pyodide WebAssembly)...');
    } else {
      options.onStatus?.('Running Python in WebAssembly...');
    }

    const worker = pyWorker;

    return new Promise<BrowserRunOutput>((resolve) => {
      let settled = false;
      let execTimer: ReturnType<typeof setTimeout> | null = null;
      let waitTimer: ReturnType<typeof setTimeout> | null = null;
      let waitingResolver: ((sub: InputSubmission) => void) | null = null;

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

      const startWaitTimer = (promptText: string, partialStdout: string, partialStderr: string) => {
        clearTimeout(loadTimer);
        if (execTimer) {
          clearTimeout(execTimer);
          execTimer = null;
        }
        if (waitTimer) clearTimeout(waitTimer);
        waitTimer = setTimeout(() => {
          finish({
            ok: false,
            mode: 'sandbox',
            language: 'python',
            stdout: partialStdout,
            stderr: `${partialStderr ? partialStderr + '\n' : ''}Timed out waiting for input after ${INPUT_WAIT_TIMEOUT_MS / 1000} seconds.`,
            durationMs: Math.max(0, Math.round(performance.now() - start)),
            exitCode: 124,
            diagnostics: [],
            summary: 'Input timed out',
          });
        }, INPUT_WAIT_TIMEOUT_MS);
        options.onWaitingForInput?.(promptText);
      };

      const cleanup = () => {
        clearTimeout(loadTimer);
        if (execTimer) clearTimeout(execTimer);
        if (waitTimer) clearTimeout(waitTimer);
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
        if (activeCancelFn === cancel) activeCancelFn = null;
        if (activeInputFn === submitInput) activeInputFn = null;
      };

      const finish = (result: ExecutionResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ result });
      };

      const cancel = () => {
        stopped = true;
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

      const submitInput = (sub: InputSubmission): boolean => {
        if (!waitingResolver || settled) return false;
        const r = waitingResolver;
        waitingResolver = null;
        r(sub);
        return true;
      };

      const handleMessage = (event: MessageEvent) => {
        const data = event.data as {
          type?: 'status' | 'output' | 'waiting_input' | 'done';
          id?: number;
          stream?: 'stdout' | 'stderr';
          text?: string;
          prompt?: string;
          message?: string;
          ok?: boolean;
          stdout?: string;
          stderr?: string;
          returnValue?: string;
          errorMessage?: string;
          line?: number;
        };
        if (data?.type === 'status') {
          if (data.message) options.onStatus?.(data.message);
          if (data.id === runId) startExecTimer();
          return;
        }
        if (data?.type === 'output' && data.stream) {
          options.onOutput?.(data.stream, data.text ?? '');
          return;
        }
        if (data?.type === 'waiting_input' && data.id === runId) {
          promptCount++;
          if (promptCount > MAX_INTERACTIVE_PROMPTS) {
            finish({
              ok: false,
              mode: 'sandbox',
              language: 'python',
              stdout: data.stdout ?? '',
              stderr: `Stopped after exceeding ${MAX_INTERACTIVE_PROMPTS} interactive input prompts.`,
              durationMs: Math.max(0, Math.round(performance.now() - start)),
              exitCode: 1,
              diagnostics: [],
              summary: 'Too many input prompts',
            });
            return;
          }
          if (data.stdout !== undefined) options.onOutput?.('stdout', data.stdout);
          if (data.stderr !== undefined) options.onOutput?.('stderr', data.stderr);
          options.onStatus?.('Waiting for input...');
          startWaitTimer(data.prompt ?? '', data.stdout ?? '', data.stderr ?? '');

          waitingResolver = (sub) => {
            if (settled || stopped) return;
            if (sub.eof) {
              eofAfterQueue = true;
            } else {
              stdinQueue.push(sub.line);
            }
            settled = true;
            cleanup();
            void runAttempt().then(resolve);
          };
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
      activeInputFn = submitInput;
      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);
      worker.postMessage({
        id: runId,
        code,
        cdnBase: PYODIDE_CDN_BASE,
        limit: MAX_OUTPUT_CHARS,
        fileName: options.fileName,
        stdinLines: stdinQueue,
        eofAfterQueue,
        args: options.args,
      });
    });
  };

  return runAttempt();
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
  const {
    code,
    language,
    fileName,
    stdin = '',
    args = [],
    workspaceFiles = [],
    onStatus,
    onOutput,
    onWaitingForInput,
  } = req;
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

  const workerOptions: WorkerRunOptions = {
    fileName,
    stdinLines: splitStdinLines(stdin),
    args,
    onStatus,
    onOutput,
    onWaitingForInput,
  };

  if (language === 'javascript') {
    onStatus?.('Running JavaScript in isolated Web Worker...');
    return runJsWorker(stripExportKeywords(code), 'javascript', workerOptions);
  }

  if (language === 'typescript') {
    onStatus?.('Transpiling TypeScript in browser...');
    const { js, diagnostics } = await transpileTypeScript(code);
    if (diagnostics.length === 0) {
      onStatus?.('Running TypeScript in isolated Web Worker...');
    }
    return runJsWorker(js, 'typescript', workerOptions, diagnostics);
  }

  if (language === 'python') {
    return runPythonInPyodide(code, workerOptions);
  }

  return null;
}
