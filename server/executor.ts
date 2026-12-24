import { Worker } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import type { ExecutionResult, SupportedLanguage } from '../src/shared/types.ts';

const EXECUTION_TIMEOUT_MS = 2500;
const MAX_OUTPUT_CHARS = 20000;

function truncate(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n... (output truncated at ${MAX_OUTPUT_CHARS} characters)`;
}

async function transpileTypeScript(code: string): Promise<{ js: string; error?: string }> {
  try {
    const esbuild = await import('esbuild');
    const result = await esbuild.transform(code, {
      loader: 'ts',
      target: 'es2022',
      format: 'cjs',
    });
    return { js: result.code };
  } catch (err) {
    // Fallback to Node 22+ native type stripping if esbuild isn't available
    try {
      const mod = await import('node:module');
      const strip = (mod as unknown as { stripTypeScriptTypes?: (src: string) => string }).stripTypeScriptTypes;
      if (typeof strip === 'function') {
        return { js: strip(code) };
      }
    } catch {
      // fall through
    }
    const message = err instanceof Error ? err.message : 'TypeScript compilation failed';
    return { js: '', error: message };
  }
}

function runJsInWorker(jsCode: string): Promise<{
  ok: boolean;
  stdout: string;
  stderr: string;
  returnValue?: string;
  exitCode: number;
}> {
  return new Promise((resolve) => {
    const workerSource = `
      const { parentPort, workerData } = require('node:worker_threads');
      const vm = require('node:vm');

      const stdoutLines = [];
      const stderrLines = [];
      let totalChars = 0;

      function formatArg(arg) {
        if (typeof arg === 'string') return arg;
        if (arg === undefined) return 'undefined';
        if (arg === null) return 'null';
        if (typeof arg === 'function') return '[Function: ' + (arg.name || 'anonymous') + ']';
        if (arg instanceof Error) return arg.stack || (arg.name + ': ' + arg.message);
        try {
          return JSON.stringify(arg, null, 2);
        } catch {
          return String(arg);
        }
      }

      function pushLine(target, args) {
        const line = args.map(formatArg).join(' ');
        if (totalChars < 24000) {
          target.push(line);
          totalChars += line.length;
        }
      }

      const sandbox = Object.create(null);
      sandbox.console = Object.freeze({
        log: (...args) => pushLine(stdoutLines, args),
        info: (...args) => pushLine(stdoutLines, args),
        debug: (...args) => pushLine(stdoutLines, args),
        warn: (...args) => pushLine(stderrLines, args),
        error: (...args) => pushLine(stderrLines, args),
        table: (data) => pushLine(stdoutLines, [data]),
      });
      sandbox.Math = Math;
      sandbox.Date = Date;
      sandbox.JSON = JSON;
      sandbox.Array = Array;
      sandbox.Object = Object;
      sandbox.String = String;
      sandbox.Number = Number;
      sandbox.Boolean = Boolean;
      sandbox.RegExp = RegExp;
      sandbox.Map = Map;
      sandbox.Set = Set;
      sandbox.WeakMap = WeakMap;
      sandbox.WeakSet = WeakSet;
      sandbox.Promise = Promise;
      sandbox.Error = Error;
      sandbox.TypeError = TypeError;
      sandbox.RangeError = RangeError;
      sandbox.SyntaxError = SyntaxError;
      sandbox.parseInt = parseInt;
      sandbox.parseFloat = parseFloat;
      sandbox.isNaN = isNaN;
      sandbox.isFinite = isFinite;
      sandbox.encodeURI = encodeURI;
      sandbox.decodeURI = decodeURI;
      sandbox.encodeURIComponent = encodeURIComponent;
      sandbox.decodeURIComponent = decodeURIComponent;
      sandbox.exports = {};
      sandbox.module = { exports: sandbox.exports };

      const context = vm.createContext(sandbox, {
        name: 'wecode-sandbox',
        codeGeneration: { strings: false, wasm: false },
      });

      try {
        const script = new vm.Script(workerData.code, { filename: 'sandbox.js' });
        const result = script.runInContext(context, { timeout: 1800 });
        if (result && typeof result.then === 'function') {
          result.then(
            (val) => {
              parentPort.postMessage({
                ok: true,
                stdout: stdoutLines.join('\\n'),
                stderr: stderrLines.join('\\n'),
                returnValue: val === undefined ? undefined : formatArg(val),
                exitCode: 0,
              });
            },
            (err) => {
              pushLine(stderrLines, [err]);
              parentPort.postMessage({
                ok: false,
                stdout: stdoutLines.join('\\n'),
                stderr: stderrLines.join('\\n'),
                exitCode: 1,
              });
            }
          );
        } else {
          parentPort.postMessage({
            ok: true,
            stdout: stdoutLines.join('\\n'),
            stderr: stderrLines.join('\\n'),
            returnValue: result === undefined ? undefined : formatArg(result),
            exitCode: 0,
          });
        }
      } catch (err) {
        pushLine(stderrLines, [err]);
        parentPort.postMessage({
          ok: false,
          stdout: stdoutLines.join('\\n'),
          stderr: stderrLines.join('\\n'),
          exitCode: 1,
        });
      }
    `;

    let settled = false;
    const worker = new Worker(workerSource, {
      eval: true,
      workerData: { code: jsCode },
      resourceLimits: {
        maxOldGenerationSizeMb: 64,
        maxYoungGenerationSizeMb: 16,
      },
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      resolve({
        ok: false,
        stdout: '',
        stderr: `Execution timed out after ${EXECUTION_TIMEOUT_MS}ms.`,
        exitCode: 124,
      });
    }, EXECUTION_TIMEOUT_MS);

    worker.once('message', (msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve({
        ok: Boolean(msg.ok),
        stdout: truncate(String(msg.stdout ?? '')),
        stderr: truncate(String(msg.stderr ?? '')),
        returnValue: msg.returnValue ? truncate(String(msg.returnValue)) : undefined,
        exitCode: Number(msg.exitCode ?? 0),
      });
    });

    worker.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve({
        ok: false,
        stdout: '',
        stderr: truncate(err.message || 'Sandbox worker error'),
        exitCode: 1,
      });
    });

    worker.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        stdout: '',
        stderr: code === 0 ? '' : `Worker exited unexpectedly with code ${code}.`,
        exitCode: code,
      });
    });
  });
}

function runStaticSyntaxCheck(
  code: string,
  language: SupportedLanguage,
): ExecutionResult {
  const started = performance.now();
  const diagnostics: Array<{ line?: number; severity: 'error' | 'warning' | 'info'; message: string }> = [];

  const stack: Array<{ char: string; line: number }> = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const openers = new Set(['(', '[', '{']);
  const lines = code.split('\n');

  let inSingle = false;
  let inDouble = false;
  let inBlockComment = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const next = line[i + 1];

      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i++;
        }
        continue;
      }

      if (!inSingle && !inDouble) {
        if ((language === 'python' || language === 'shell' || language === 'yaml') && ch === '#') break;
        if ((language === 'java' || language === 'cpp' || language === 'go' || language === 'css') && ch === '/' && next === '/') break;
        if ((language === 'java' || language === 'cpp' || language === 'go' || language === 'css') && ch === '/' && next === '*') {
          inBlockComment = true;
          i++;
          continue;
        }
        if (language === 'sql' && ch === '-' && next === '-') break;
      }

      if (ch === '\\' && (inSingle || inDouble)) {
        i++;
        continue;
      }
      if (ch === "'" && !inDouble) {
        inSingle = !inSingle;
        continue;
      }
      if (ch === '"' && !inSingle) {
        inDouble = !inDouble;
        continue;
      }
      if (inSingle || inDouble) continue;

      if (openers.has(ch)) {
        stack.push({ char: ch, line: lineIdx + 1 });
      } else if (pairs[ch]) {
        const last = stack.pop();
        if (!last || last.char !== pairs[ch]) {
          diagnostics.push({
            line: lineIdx + 1,
            severity: 'error',
            message: `Unmatched closing '${ch}' on line ${lineIdx + 1}.`,
          });
        }
      }
    }
  }

  if (inSingle || inDouble) {
    diagnostics.push({ severity: 'error', message: 'Unterminated string literal detected.' });
  }
  if (inBlockComment) {
    diagnostics.push({ severity: 'error', message: 'Unterminated block comment (/* ... */).' });
  }
  for (const unclosed of stack) {
    diagnostics.push({
      line: unclosed.line,
      severity: 'error',
      message: `Unclosed '${unclosed.char}' opened on line ${unclosed.line}.`,
    });
  }

  if (language === 'python') {
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (/^(def|class|if|elif|else|for|while|try|except|finally|with)\b/.test(trimmed) && !trimmed.endsWith(':') && !trimmed.includes('#')) {
        diagnostics.push({
          line: idx + 1,
          severity: 'warning',
          message: `Line ${idx + 1} appears to open a block without a trailing ':' colon.`,
        });
      }
    });
  }

  if (language === 'java' && !/\bclass\b|\binterface\b|\brecord\b|\benum\b/.test(code)) {
    diagnostics.push({
      severity: 'warning',
      message: 'No Java class, interface, record, or enum declaration found.',
    });
  }

  const hasErrors = diagnostics.some((d) => d.severity === 'error');
  const durationMs = Math.round(performance.now() - started);

  return {
    ok: !hasErrors,
    mode: 'static-check',
    language,
    stdout: hasErrors
      ? ''
      : `Static syntax check passed for ${language} (${lines.length} lines, ${code.length} chars).\nDirect runtime execution in this workspace runs JavaScript, TypeScript, HTML preview, JSON validation, and Markdown preview. For ${language} walkthroughs or debugging, open the AI Assistant panel.`,
    stderr: hasErrors
      ? diagnostics.filter((d) => d.severity === 'error').map((d) => d.message).join('\n')
      : '',
    durationMs,
    exitCode: hasErrors ? 1 : 0,
    diagnostics,
    summary: hasErrors
      ? `${diagnostics.filter((d) => d.severity === 'error').length} syntax issue(s) found`
      : `${diagnostics.length} warning(s), 0 syntax errors`,
  };
}

export async function executeCode(code: string, language: SupportedLanguage): Promise<ExecutionResult> {
  const started = performance.now();

  if (language === 'javascript') {
    const res = await runJsInWorker(code);
    return {
      ...res,
      mode: 'sandbox',
      language,
      durationMs: Math.round(performance.now() - started),
      summary: res.ok ? 'Executed in isolated JS sandbox' : 'Runtime error in sandbox',
    };
  }

  if (language === 'typescript') {
    const compiled = await transpileTypeScript(code);
    if (compiled.error) {
      return {
        ok: false,
        mode: 'sandbox',
        language,
        stdout: '',
        stderr: truncate(`TypeScript compile error:\n${compiled.error}`),
        durationMs: Math.round(performance.now() - started),
        exitCode: 1,
        diagnostics: [{ severity: 'error', message: compiled.error }],
        summary: 'TypeScript compilation failed',
      };
    }
    const res = await runJsInWorker(compiled.js);
    return {
      ...res,
      mode: 'sandbox',
      language,
      durationMs: Math.round(performance.now() - started),
      summary: res.ok ? 'Compiled TS and executed in isolated sandbox' : 'Runtime error in sandbox',
    };
  }

  if (language === 'html') {
    return {
      ok: true,
      mode: 'preview',
      language,
      stdout: 'Rendered live HTML preview in sandboxed frame.',
      stderr: '',
      previewHtml: code,
      durationMs: Math.round(performance.now() - started),
      exitCode: 0,
      summary: 'Live HTML preview ready',
    };
  }

  if (language === 'markdown') {
    return {
      ok: true,
      mode: 'preview',
      language,
      stdout: 'Rendered Markdown preview.',
      stderr: '',
      durationMs: Math.round(performance.now() - started),
      exitCode: 0,
      summary: 'Markdown preview ready',
    };
  }

  if (language === 'json') {
    try {
      const parsed = JSON.parse(code);
      const formatted = JSON.stringify(parsed, null, 2);
      const topType = Array.isArray(parsed)
        ? `Array (${parsed.length} items)`
        : parsed && typeof parsed === 'object'
          ? `Object (${Object.keys(parsed as object).length} keys)`
          : typeof parsed;
      return {
        ok: true,
        mode: 'validate',
        language,
        stdout: `Valid JSON — ${topType}\n\n${truncate(formatted)}`,
        stderr: '',
        durationMs: Math.round(performance.now() - started),
        exitCode: 0,
        summary: `Valid JSON (${topType})`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON';
      return {
        ok: false,
        mode: 'validate',
        language,
        stdout: '',
        stderr: msg,
        durationMs: Math.round(performance.now() - started),
        exitCode: 1,
        diagnostics: [{ severity: 'error', message: msg }],
        summary: 'JSON syntax error',
      };
    }
  }

  return runStaticSyntaxCheck(code, language);
}
