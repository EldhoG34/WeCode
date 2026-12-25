import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Trash2,
} from 'lucide-react';
import { LANGUAGE_SHORT } from '../lib/format';
import type { ProjectNode } from '../shared/types';

interface FileExplorerProps {
  projectName: string;
  nodes: ProjectNode[];
  activeFileId: string | null;
  canEdit: boolean;
  onSelectFile: (node: ProjectNode) => void;
  onCreateNode: (parentId: string | null, type: 'file' | 'folder', name: string) => Promise<void>;
  onRenameNode: (nodeId: string, name: string) => Promise<void>;
  onDeleteNode: (nodeId: string) => Promise<void>;
  onDownloadFile: (node: ProjectNode) => void;
}

export function FileExplorer({
  projectName,
  nodes,
  activeFileId,
  canEdit,
  onSelectFile,
  onCreateNode,
  onRenameNode,
  onDeleteNode,
  onDownloadFile,
}: FileExplorerProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    for (const n of nodes) {
      if (n.type === 'folder') initial.add(n.id);
    }
    return initial;
  });

  const [creating, setCreating] = useState<{ parentId: string | null; type: 'file' | 'folder' } | null>(null);
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, ProjectNode[]>();
    for (const node of nodes) {
      const key = node.parentId ?? null;
      const list = map.get(key) ?? [];
      list.push(node);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    }
    return map;
  }, [nodes]);

  function toggleFolder(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submitCreate() {
    if (!creating) return;
    const trimmed = newName.trim();
    if (!trimmed) {
      setCreating(null);
      return;
    }
    setError(null);
    try {
      await onCreateNode(creating.parentId, creating.type, trimmed);
      if (creating.parentId) {
        setExpanded((prev) => new Set(prev).add(creating.parentId!));
      }
      setCreating(null);
      setNewName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create item.');
    }
  }

  async function submitRename(nodeId: string) {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingId(null);
      return;
    }
    setError(null);
    try {
      await onRenameNode(nodeId, trimmed);
      setRenamingId(null);
      setRenameValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to rename item.');
    }
  }

  function startCreate(type: 'file' | 'folder') {
    const targetParent = selectedFolderId && nodes.some((n) => n.id === selectedFolderId && n.type === 'folder')
      ? selectedFolderId
      : null;
    if (targetParent) {
      setExpanded((prev) => new Set(prev).add(targetParent));
    }
    setCreating({ parentId: targetParent, type });
    setNewName('');
    setError(null);
  }

  function renderCreateInput(parentId: string | null, depth: number) {
    if (!creating || creating.parentId !== parentId) return null;
    return (
      <div
        className="flex items-center gap-1.5 px-2 py-1"
        style={{ paddingLeft: `${depth * 14 + 12}px` }}
      >
        {creating.type === 'folder' ? (
          <Folder className="h-3.5 w-3.5 shrink-0 text-blue-500" />
        ) : (
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        )}
        <input
          type="text"
          autoFocus
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submitCreate();
            if (e.key === 'Escape') {
              setCreating(null);
              setNewName('');
            }
          }}
          onBlur={() => void submitCreate()}
          placeholder={creating.type === 'folder' ? 'folder-name' : 'file.ts'}
          className="w-full rounded border border-blue-500 bg-white px-1.5 py-0.5 text-xs text-slate-900 focus:outline-none dark:bg-[#0D1117] dark:text-slate-100"
        />
      </div>
    );
  }

  function renderTree(parentId: string | null, depth: number) {
    const items = childrenByParent.get(parentId) ?? [];
    return (
      <>
        {renderCreateInput(parentId, depth)}
        {items.map((node) => {
          const isFolder = node.type === 'folder';
          const isOpen = expanded.has(node.id);
          const isActive = node.id === activeFileId;
          const isSelectedFolder = isFolder && node.id === selectedFolderId;

          if (renamingId === node.id) {
            return (
              <div
                key={node.id}
                className="flex items-center gap-1.5 px-2 py-1"
                style={{ paddingLeft: `${depth * 14 + 12}px` }}
              >
                <input
                  type="text"
                  autoFocus
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void submitRename(node.id);
                    if (e.key === 'Escape') {
                      setRenamingId(null);
                      setRenameValue('');
                    }
                  }}
                  onBlur={() => void submitRename(node.id)}
                  className="w-full rounded border border-blue-500 bg-white px-1.5 py-0.5 text-xs text-slate-900 focus:outline-none dark:bg-[#0D1117] dark:text-slate-100"
                />
              </div>
            );
          }

          return (
            <div key={node.id}>
              <div
                className={`group flex items-center justify-between gap-1 pr-1.5 py-1 text-xs cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-blue-500/12 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300 font-medium'
                    : isSelectedFolder
                      ? 'bg-slate-200/70 text-slate-900 dark:bg-white/[0.06] dark:text-slate-100'
                      : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.04]'
                }`}
                style={{ paddingLeft: `${depth * 14 + 8}px` }}
                onClick={() => {
                  if (isFolder) {
                    setSelectedFolderId(node.id);
                    toggleFolder(node.id);
                  } else {
                    setSelectedFolderId(node.parentId ?? null);
                    onSelectFile(node);
                  }
                }}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  {isFolder ? (
                    <>
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      )}
                      {isOpen ? (
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-blue-500/80" />
                      ) : (
                        <Folder className="h-3.5 w-3.5 shrink-0 text-blue-500/80" />
                      )}
                    </>
                  ) : (
                    <>
                      <span className="w-3.5 shrink-0" />
                      <FileCode2 className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-blue-500' : 'text-slate-400'}`} />
                    </>
                  )}
                  <span className="truncate">{node.name}</span>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  {!isFolder && (
                    <span className="font-mono text-[10px] text-slate-400 group-hover:hidden pr-1">
                      {LANGUAGE_SHORT[node.language ?? 'plaintext']}
                    </span>
                  )}
                  <div className="hidden group-hover:flex items-center gap-0.5">
                    {!isFolder && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDownloadFile(node);
                        }}
                        title="Download file"
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200"
                      >
                        <Download className="h-3 w-3" />
                      </button>
                    )}
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRenamingId(node.id);
                            setRenameValue(node.name);
                          }}
                          title="Rename"
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(node.id);
                          }}
                          title="Delete"
                          className="rounded p-0.5 text-slate-400 hover:bg-red-500/15 hover:text-red-500"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {confirmDeleteId === node.id && (
                <div
                  className="mx-2 my-1 flex items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/5 px-2.5 py-1.5 text-[11px]"
                >
                  <span className="truncate text-red-600 dark:text-red-400">Delete {node.name}?</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        setConfirmDeleteId(null);
                        await onDeleteNode(node.id);
                      }}
                      className="rounded bg-red-600 px-1.5 py-0.5 font-medium text-white hover:bg-red-500"
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded px-1.5 py-0.5 text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-white/10"
                    >
                      No
                    </button>
                  </div>
                </div>
              )}

              {isFolder && isOpen && renderTree(node.id, depth + 1)}
            </div>
          );
        })}
      </>
    );
  }

  return (
    <aside className="flex h-full w-full flex-col bg-slate-50/70 dark:bg-[#11161F] select-none">
      <div className="flex h-10 items-center justify-between gap-2 border-b border-slate-200 px-3 dark:border-[#1E2532]">
        <button
          type="button"
          onClick={() => setSelectedFolderId(null)}
          className="truncate text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400"
          title="Click to create items at root level"
        >
          {projectName}
        </button>
        {canEdit && (
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => startCreate('file')}
              title="New file"
              className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => startCreate('folder')}
              title="New folder"
              className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="mx-2 mt-2 rounded border border-red-500/30 bg-red-500/5 px-2.5 py-1.5 text-[11px] text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      <div className="flex-1 overflow-y-auto py-1.5">
        {nodes.length === 0 && !creating ? (
          <div className="px-4 py-8 text-center">
            <p className="text-xs text-slate-500 dark:text-slate-400">No files in this project yet.</p>
            {canEdit && (
              <button
                type="button"
                onClick={() => startCreate('file')}
                className="mt-2.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
              >
                Create first file
              </button>
            )}
          </div>
        ) : (
          renderTree(null, 0)
        )}
      </div>

      {!canEdit && (
        <div className="border-t border-slate-200 px-3 py-2 text-[11px] text-slate-500 dark:border-[#1E2532] dark:text-slate-400">
          View-only access in this room
        </div>
      )}
    </aside>
  );
}
