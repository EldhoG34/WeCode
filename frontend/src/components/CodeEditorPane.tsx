import { useEffect, useRef, useState } from 'react';
import Editor, { loader, type OnMount } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker.js?worker';
import cssWorker from 'monaco-editor/language/css/css.worker.js?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker.js?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';
import type * as Y from 'yjs';
import type { PresenceParticipant, SupportedLanguage } from '../shared/types';

// Configure Monaco to load strictly from local Vite-bundled workers (no external CDN dependency)
if (typeof window !== 'undefined' && !window.MonacoEnvironment) {
  window.MonacoEnvironment = {
    getWorker(_moduleId: string, label: string) {
      if (label === 'json') return new jsonWorker();
      if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
      if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
      if (label === 'typescript' || label === 'javascript') return new tsWorker();
      return new editorWorker();
    },
  };
}

loader.config({ monaco });

function mapLanguage(lang: SupportedLanguage): string {
  switch (lang) {
    case 'typescript': return 'typescript';
    case 'javascript': return 'javascript';
    case 'python': return 'python';
    case 'java': return 'java';
    case 'cpp': return 'cpp';
    case 'go': return 'go';
    case 'html': return 'html';
    case 'css': return 'css';
    case 'json': return 'json';
    case 'markdown': return 'markdown';
    case 'sql': return 'sql';
    case 'yaml': return 'yaml';
    case 'shell': return 'shell';
    default: return 'plaintext';
  }
}

function applyMinimalYjsDiff(yText: Y.Text, nextValue: string, origin: string): void {
  const doc = yText.doc;
  const current = yText.toString();
  if (current === nextValue) return;

  let start = 0;
  const minLen = Math.min(current.length, nextValue.length);
  while (start < minLen && current.charCodeAt(start) === nextValue.charCodeAt(start)) {
    start++;
  }

  let endCurrent = current.length;
  let endNext = nextValue.length;
  while (
    endCurrent > start &&
    endNext > start &&
    current.charCodeAt(endCurrent - 1) === nextValue.charCodeAt(endNext - 1)
  ) {
    endCurrent--;
    endNext--;
  }

  const run = () => {
    if (endCurrent > start) {
      yText.delete(start, endCurrent - start);
    }
    if (endNext > start) {
      yText.insert(start, nextValue.slice(start, endNext));
    }
  };

  if (doc) {
    doc.transact(run, origin);
  } else {
    run();
  }
}

interface CodeEditorPaneProps {
  fileId: string;
  fileName: string;
  language: SupportedLanguage;
  fallbackContent: string;
  yDoc: Y.Doc | null;
  ySynced: boolean;
  yReadyVersion: number;
  readOnly: boolean;
  theme: 'dark' | 'light';
  fontSize: number;
  remoteParticipants: PresenceParticipant[];
  onCursorChange: (cursor: PresenceParticipant['cursor']) => void;
  onContentChange: (content: string) => void;
  onSelectionChange: (selected: string) => void;
  onSaveShortcut: () => void;
  onRegisterEditorActions?: (actions: {
    replaceAll: (code: string) => void;
    insertAtCursor: (code: string) => void;
    revealLine: (line: number) => void;
    getSelection: () => string;
  }) => void;
}

export function CodeEditorPane({
  fileId,
  fileName,
  language,
  fallbackContent,
  yDoc,
  ySynced,
  yReadyVersion,
  readOnly,
  theme,
  fontSize,
  remoteParticipants,
  onCursorChange,
  onContentChange,
  onSelectionChange,
  onSaveShortcut,
  onRegisterEditorActions,
}: CodeEditorPaneProps) {
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [editorReady, setEditorReady] = useState(false);
  const applyingRemoteRef = useRef(false);
  const widgetsRef = useRef<monaco.editor.IContentWidget[]>([]);
  const decorationsRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const styleTagRef = useRef<HTMLStyleElement | null>(null);

  const onCursorChangeRef = useRef(onCursorChange);
  const onContentChangeRef = useRef(onContentChange);
  const onSelectionChangeRef = useRef(onSelectionChange);
  const onSaveShortcutRef = useRef(onSaveShortcut);

  useEffect(() => {
    onCursorChangeRef.current = onCursorChange;
    onContentChangeRef.current = onContentChange;
    onSelectionChangeRef.current = onSelectionChange;
    onSaveShortcutRef.current = onSaveShortcut;
  }, [onCursorChange, onContentChange, onSelectionChange, onSaveShortcut]);

  const handleMount: OnMount = (editor, monacoInstance) => {
    editorRef.current = editor;
    decorationsRef.current = editor.createDecorationsCollection([]);
    editor.getModel()?.setEOL(monacoInstance.editor.EndOfLineSequence.LF);

    monacoInstance.editor.defineTheme('wecode-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#0D1117',
        'editor.lineHighlightBackground': '#161B22',
        'editorGutter.background': '#0D1117',
        'editorLineNumber.foreground': '#485263',
        'editorLineNumber.activeForeground': '#9FB0C7',
        'editor.selectionBackground': '#264F78',
      },
    });

    monacoInstance.editor.defineTheme('wecode-light', {
      base: 'vs',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#FFFFFF',
        'editor.lineHighlightBackground': '#F1F5F9',
        'editorGutter.background': '#FFFFFF',
      },
    });

    monacoInstance.editor.setTheme(theme === 'dark' ? 'wecode-dark' : 'wecode-light');

    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
      onSaveShortcutRef.current();
    });

    editor.onDidChangeCursorPosition((e) => {
      const sel = editor.getSelection();
      onCursorChangeRef.current({
        lineNumber: e.position.lineNumber,
        column: e.position.column,
        selectionStartLineNumber: sel?.startLineNumber,
        selectionStartColumn: sel?.startColumn,
        selectionEndLineNumber: sel?.endLineNumber,
        selectionEndColumn: sel?.endColumn,
      });
    });

    editor.onDidChangeCursorSelection(() => {
      const sel = editor.getSelection();
      const model = editor.getModel();
      if (sel && model && !sel.isEmpty()) {
        onSelectionChangeRef.current(model.getValueInRange(sel));
      } else {
        onSelectionChangeRef.current('');
      }
    });

    onRegisterEditorActions?.({
      replaceAll: (code: string) => {
        const model = editor.getModel();
        if (!model) return;
        const fullRange = model.getFullModelRange();
        editor.executeEdits('wecode-ai-apply', [
          { range: fullRange, text: code, forceMoveMarkers: true },
        ]);
        editor.focus();
      },
      insertAtCursor: (code: string) => {
        const sel = editor.getSelection();
        if (!sel) return;
        editor.executeEdits('wecode-ai-insert', [
          { range: sel, text: code, forceMoveMarkers: true },
        ]);
        editor.focus();
      },
      revealLine: (line: number) => {
        editor.revealLineInCenter(line);
        editor.setPosition({ lineNumber: line, column: 1 });
        editor.focus();
      },
      getSelection: () => {
        const sel = editor.getSelection();
        const model = editor.getModel();
        if (sel && model && !sel.isEmpty()) return model.getValueInRange(sel);
        return '';
      },
    });

    setEditorReady(true);
  };

  // Sync theme changes dynamically
  useEffect(() => {
    monaco.editor.setTheme(theme === 'dark' ? 'wecode-dark' : 'wecode-light');
  }, [theme]);

  // Bind active file to Yjs Y.Text once both Monaco and Y.Doc are ready
  useEffect(() => {
    const editor = editorRef.current;
    if (!editorReady || !yDoc || !editor) return;

    const yText = yDoc.getText(`file:${fileId}`);
    const initMap = yDoc.getMap<boolean>('meta:init');
    const model = editor.getModel();
    if (model) {
      model.setEOL(monaco.editor.EndOfLineSequence.LF);
    }

    const syncFromYjs = () => {
      const activeEditor = editorRef.current;
      const activeModel = activeEditor?.getModel();
      if (!activeEditor || !activeModel) return;
      const current = activeModel.getValue();
      const yValue = yText.toString();
      if (current === yValue) return;

      // Compute minimal single-range diff to preserve cursor position & scroll smoothly
      let start = 0;
      const minLen = Math.min(current.length, yValue.length);
      while (start < minLen && current.charCodeAt(start) === yValue.charCodeAt(start)) {
        start++;
      }
      let endCurrent = current.length;
      let endNext = yValue.length;
      while (
        endCurrent > start &&
        endNext > start &&
        current.charCodeAt(endCurrent - 1) === yValue.charCodeAt(endNext - 1)
      ) {
        endCurrent--;
        endNext--;
      }

      const startPos = activeModel.getPositionAt(start);
      const endPos = activeModel.getPositionAt(endCurrent);
      const editRange = new monaco.Range(
        startPos.lineNumber,
        startPos.column,
        endPos.lineNumber,
        endPos.column,
      );
      const insertText = yValue.slice(start, endNext);

      applyingRemoteRef.current = true;
      const prevScroll = activeEditor.getScrollTop();
      try {
        activeModel.applyEdits([
          { range: editRange, text: insertText, forceMoveMarkers: false },
        ]);
        activeEditor.setScrollTop(prevScroll);
      } finally {
        applyingRemoteRef.current = false;
      }
      onContentChangeRef.current(yValue);
    };

    // Initial sync: pull existing CRDT text, or seed DB content once server sync confirms room is empty
    if (model) {
      if (yText.length > 0 || initMap.get(fileId)) {
        syncFromYjs();
      } else if (ySynced && fallbackContent.length > 0 && !readOnly) {
        yDoc.transact(() => {
          initMap.set(fileId, true);
          applyMinimalYjsDiff(yText, fallbackContent, 'local-init');
        }, 'local-init');
      }
    }

    const observer = (_event: Y.YTextEvent, transaction: Y.Transaction) => {
      if (transaction.origin === 'local') return;
      syncFromYjs();
    };
    yText.observe(observer);
    return () => {
      yText.unobserve(observer);
    };
  }, [editorReady, yDoc, fileId, ySynced, yReadyVersion, fallbackContent, readOnly]);

  // Render live remote collaborator cursors & selection highlights in Monaco
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;

    // Remove previous widgets
    for (const widget of widgetsRef.current) {
      try {
        editor.removeContentWidget(widget);
      } catch {
        // ignore if already removed
      }
    }
    widgetsRef.current = [];

    const activeRemotes = remoteParticipants.filter(
      (p) => p.activeFileId === fileId && p.cursor !== null,
    );

    if (!styleTagRef.current) {
      const style = document.createElement('style');
      style.setAttribute('data-wecode-cursors', 'true');
      document.head.appendChild(style);
      styleTagRef.current = style;
    }

    const cssRules: string[] = [];
    const decorations: monaco.editor.IModelDeltaDecoration[] = [];

    activeRemotes.forEach((p) => {
      const safeId = p.userId.replace(/[^a-zA-Z0-9_-]/g, '');
      const color = /^#[0-9A-Fa-f]{6}$/.test(p.avatarColor) ? p.avatarColor : '#3B82F6';
      cssRules.push(`.wecode-cur-${safeId} { border-left: 2px solid ${color}; }`);
      cssRules.push(`.wecode-sel-${safeId} { background-color: ${color}33; }`);

      const cur = p.cursor!;
      if (
        cur.selectionStartLineNumber &&
        cur.selectionStartColumn &&
        cur.selectionEndLineNumber &&
        cur.selectionEndColumn &&
        (cur.selectionStartLineNumber !== cur.selectionEndLineNumber ||
          cur.selectionStartColumn !== cur.selectionEndColumn)
      ) {
        decorations.push({
          range: new monaco.Range(
            cur.selectionStartLineNumber,
            cur.selectionStartColumn,
            cur.selectionEndLineNumber,
            cur.selectionEndColumn,
          ),
          options: { className: `wecode-sel-${safeId}` },
        });
      }

      decorations.push({
        range: new monaco.Range(cur.lineNumber, cur.column, cur.lineNumber, cur.column),
        options: {
          className: `wecode-cur-${safeId}`,
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      });

      const widget: monaco.editor.IContentWidget = {
        getId: () => `wecode-widget-${safeId}`,
        getDomNode: () => {
          const el = document.createElement('div');
          el.className = 'wecode-remote-cursor-label';
          el.style.backgroundColor = color;
          el.textContent = p.displayName.split(' ')[0];
          return el;
        },
        getPosition: () => ({
          position: { lineNumber: cur.lineNumber, column: cur.column },
          preference: [monaco.editor.ContentWidgetPositionPreference.ABOVE],
        }),
      };
      editor.addContentWidget(widget);
      widgetsRef.current.push(widget);
    });

    styleTagRef.current.textContent = cssRules.join('\n');
    decorationsRef.current?.set(decorations);

    return () => {
      for (const widget of widgetsRef.current) {
        try {
          editor.removeContentWidget(widget);
        } catch {
          // ignore
        }
      }
      widgetsRef.current = [];
    };
  }, [remoteParticipants, fileId]);

  useEffect(() => {
    return () => {
      styleTagRef.current?.remove();
      styleTagRef.current = null;
    };
  }, []);

  const initialValue = yDoc
    ? yDoc.getText(`file:${fileId}`).toString() || fallbackContent
    : fallbackContent;

  return (
    <div className="h-full w-full relative overflow-hidden">
      <Editor
        path={`wecode:///${fileId}/${fileName}`}
        language={mapLanguage(language)}
        defaultValue={initialValue}
        theme={theme === 'dark' ? 'wecode-dark' : 'wecode-light'}
        onMount={handleMount}
        onChange={(value) => {
          const next = value ?? '';
          onContentChange(next);
          if (!applyingRemoteRef.current && yDoc && !readOnly) {
            const yText = yDoc.getText(`file:${fileId}`);
            const initMap = yDoc.getMap<boolean>('meta:init');
            yDoc.transact(() => {
              if (!initMap.get(fileId)) initMap.set(fileId, true);
              applyMinimalYjsDiff(yText, next, 'local');
            }, 'local');
          }
        }}
        options={{
          readOnly,
          fontSize,
          fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
          fontLigatures: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          tabSize: 2,
          wordWrap: 'off',
          smoothScrolling: true,
          cursorSmoothCaretAnimation: 'on',
          padding: { top: 12, bottom: 12 },
          renderLineHighlight: 'line',
          lineNumbersMinChars: 3,
          bracketPairColorization: { enabled: true },
        }}
      />
    </div>
  );
}
