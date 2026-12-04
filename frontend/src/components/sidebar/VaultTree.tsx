import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { TreeFolderNode, TreeNode } from '../../types';
import { getFolderColor } from '../../utils/wikilinks';

function countFilesInFolder(node: TreeFolderNode): number {
  let count = 0;
  for (const child of node.children) {
    if (child.type === 'file') count += 1;
    else count += countFilesInFolder(child);
  }
  return count;
}

interface VaultTreeProps {
  tree: TreeNode[];
  activeNotePath: string | null;
  focusedNotebook?: string;
  onSelectNote: (path: string) => void;
  onDeleteNotes: (paths: string[]) => Promise<void>;
  onDeleteNotebook: (path: string) => Promise<void>;
}

export function VaultTree({
  tree,
  activeNotePath,
  focusedNotebook = '',
  onSelectNote,
  onDeleteNotes,
  onDeleteNotebook,
}: VaultTreeProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!activeNotePath || !activeNotePath.includes('/')) return;
    const parts = activeNotePath.split('/').slice(0, -1);
    const ancestors: string[] = [];
    let acc = '';
    for (const part of parts) {
      if (!part) continue;
      acc = acc ? `${acc}/${part}` : part;
      ancestors.push(acc);
    }
    if (ancestors.length === 0) return;
    setExpanded((prev) => {
      if (ancestors.every((a) => prev[a])) return prev;
      const next = { ...prev };
      for (const a of ancestors) next[a] = true;
      return next;
    });
  }, [activeNotePath]);

  const toggleFolder = (path: string) => {
    setExpanded((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const renderNode = (node: TreeNode, depth = 0) => {
    if (node.type === 'folder') {
      const isCollapsed = !expanded[node.path];
      const folderStyle = getFolderColor(node.path);
      const count = countFilesInFolder(node);
      const isFocused = Boolean(focusedNotebook && node.path === focusedNotebook);

      return (
        <div key={node.path}>
          <div
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            className={`group pr-1.5 py-1 flex items-center gap-1 text-xs font-medium rounded-md transition ${
              isFocused
                ? 'bg-indigo-500/12 border border-indigo-400/25 text-slate-100'
                : 'border border-transparent text-slate-300 hover:text-slate-100 hover:bg-slate-800/50'
            }`}
          >
            <button
              type="button"
              onClick={() => toggleFolder(node.path)}
              className="flex-1 min-w-0 flex items-center gap-1.5 text-left py-0.5 cursor-pointer"
            >
              {isCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
              {isCollapsed ? (
                <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: folderStyle.hex }} />
              ) : (
                <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: folderStyle.hex }} />
              )}
              <span className="truncate flex-1">{node.name}</span>
              {isFocused && (
                <span
                  title="Активный диалог сфокусирован на этом блокноте"
                  className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-500/20 text-indigo-200 border border-indigo-400/35 shrink-0"
                >
                  фокус
                </span>
              )}
              <span className="text-[10px] text-slate-500 group-hover:text-slate-400 tabular-nums shrink-0">
                {count}
              </span>
            </button>

            {confirmDeleteFolder === node.path ? (
              <div
                className="shrink-0 inline-flex items-center gap-1"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (deleting) return;
                    setDeleting(true);
                    try {
                      await onDeleteNotebook(node.path);
                      setConfirmDeleteFolder(null);
                    } finally {
                      setDeleting(false);
                    }
                  }}
                  disabled={deleting}
                  className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[10px] font-medium cursor-pointer"
                  title={`Переместить блокнот «${node.name}» в корзину (.trash)`}
                >
                  {deleting ? '...' : 'Да'}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDeleteFolder(null);
                  }}
                  className="p-0.5 text-slate-400 hover:text-slate-100 cursor-pointer"
                  title="Отмена"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmDeleteFolder(node.path);
                  setConfirmDeletePath(null);
                }}
                title="Удалить блокнот (в корзину)"
                aria-label={`Удалить блокнот ${node.name}`}
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-slate-500 hover:text-rose-300 p-0.5 rounded transition cursor-pointer shrink-0"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>

          {!isCollapsed && (
            <div className="space-y-0.5 mt-0.5">
              {node.children.map((child) => renderNode(child, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    const isActive = activeNotePath === node.path;

    return (
      <div
        key={node.path}
        style={{ paddingLeft: `${10 + depth * 12}px` }}
        className={`group pr-1.5 py-1 rounded-md flex items-center gap-1.5 text-xs transition ${
          isActive
            ? 'bg-indigo-500/18 text-indigo-100 border border-indigo-400/30'
            : 'text-slate-300 hover:bg-slate-800/55 border border-transparent'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectNote(node.path)}
          className="flex-1 min-w-0 flex items-center gap-1.5 text-left py-0.5 cursor-pointer"
          title={`${node.title} (${node.path})`}
        >
          {node.is_context ? (
            <span
              title="Файл правил блокнота (_context.md) — подключается автоматически"
              className="w-4 h-4 flex items-center justify-center shrink-0 text-amber-400/90"
            >
              <Settings className="w-3.5 h-3.5" />
            </span>
          ) : (
            <FileText
              className={`w-3.5 h-3.5 shrink-0 ${
                isActive ? 'text-indigo-300' : 'text-slate-500 group-hover:text-slate-400'
              }`}
            />
          )}
          <span className={`truncate ${node.is_context ? 'text-amber-200/90 font-medium' : ''}`}>
            {node.is_context ? '_context.md' : node.title || node.name}
          </span>
        </button>

        {node.is_context ? (
          <span className="shrink-0 text-[9px] uppercase tracking-wider px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
            ctx
          </span>
        ) : confirmDeletePath === node.path ? (
          <div
            className="shrink-0 inline-flex items-center gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation();
                if (deleting) return;
                setDeleting(true);
                try {
                  await onDeleteNotes([node.path]);
                  setConfirmDeletePath(null);
                } finally {
                  setDeleting(false);
                }
              }}
              disabled={deleting}
              className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[10px] font-medium cursor-pointer"
              title="Переместить в корзину (.trash)"
            >
              {deleting ? '...' : 'Да'}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDeletePath(null);
              }}
              className="p-0.5 text-slate-400 hover:text-slate-100 cursor-pointer"
              title="Отмена"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setConfirmDeletePath(node.path);
            }}
            title="Удалить заметку (в корзину)"
            aria-label={`Удалить ${node.title || node.name}`}
            className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-slate-500 hover:text-rose-300 p-0.5 rounded transition cursor-pointer shrink-0"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  if (tree.length === 0) {
    return (
      <div className="text-xs text-slate-500 px-2 py-4 text-center">
        Vault пуст
      </div>
    );
  }

  return <>{tree.map((node) => renderNode(node, 0))}</>;
}
