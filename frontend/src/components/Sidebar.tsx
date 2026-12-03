import { useEffect, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  Layers,
  Loader2,
  RotateCcw,
  Search,
  Settings,
  Square,
  X,
} from 'lucide-react';
import { searchRag } from '../api';
import type { RagHit, TreeFolderNode, TreeNode } from '../types';
import { getFolderColor } from '../utils/wikilinks';

interface SidebarProps {
  tree: TreeNode[];
  activeNotePath: string | null;
  scopePaths: string[];
  scopeOnly: boolean;
  onSelectNote: (path: string) => void;
  onToggleScopePath: (path: string) => void;
  onToggleScopeOnly: () => void;
  onClearScope: () => void;
}

function countFilesInFolder(node: TreeFolderNode): number {
  let count = 0;
  for (const child of node.children) {
    if (child.type === 'file') count += 1;
    else count += countFilesInFolder(child);
  }
  return count;
}

export function Sidebar({
  tree,
  activeNotePath,
  scopePaths,
  scopeOnly,
  onSelectNote,
  onToggleScopePath,
  onToggleScopeOnly,
  onClearScope,
}: SidebarProps) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<RagHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      setSearching(false);
      setSearchError(null);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchRag({
          q,
          top_k: 10,
          scope: scopePaths,
          scope_only: scopeOnly && scopePaths.length > 0,
        });
        if (!cancelled) {
          setHits(res.hits);
          setSearchError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setSearchError(err instanceof Error ? err.message : 'Ошибка поиска');
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, scopePaths, scopeOnly]);

  const toggleFolder = (path: string) => {
    setCollapsed((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const scopeSet = new Set(scopePaths);

  const renderNode = (node: TreeNode, depth = 0) => {
    if (node.type === 'folder') {
      const isCollapsed = Boolean(collapsed[node.path]);
      const folderStyle = getFolderColor(node.path);
      const count = countFilesInFolder(node);

      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() => toggleFolder(node.path)}
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            className="w-full pr-2 py-1.5 flex items-center gap-1.5 text-left text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-slate-800/50 rounded-md transition cursor-pointer group"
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
            <span className="text-[10px] text-slate-500 group-hover:text-slate-400 tabular-nums">
              {count}
            </span>
          </button>

          {!isCollapsed && (
            <div className="space-y-0.5 mt-0.5">
              {node.children.map((child) => renderNode(child, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    const isActive = activeNotePath === node.path;
    const isChecked = scopeSet.has(node.path);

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
        {node.is_context ? (
          <span
            title="Файл правил блокнота (_context.md) — подключается автоматически"
            className="w-4 h-4 flex items-center justify-center shrink-0 text-amber-400/90"
          >
            <Settings className="w-3.5 h-3.5" />
          </span>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleScopePath(node.path);
            }}
            title={isChecked ? 'Убрать из фокуса чата' : 'Добавить в фокус чата'}
            className="w-4 h-4 flex items-center justify-center shrink-0 text-slate-500 hover:text-indigo-300 cursor-pointer"
          >
            {isChecked ? (
              <CheckSquare className="w-3.5 h-3.5 text-indigo-400" />
            ) : (
              <Square className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => onSelectNote(node.path)}
          className="flex-1 min-w-0 flex items-center gap-1.5 text-left py-0.5 cursor-pointer"
          title={`${node.title} (${node.path})`}
        >
          {!node.is_context && (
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

        {node.is_context && (
          <span className="shrink-0 text-[9px] uppercase tracking-wider px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
            ctx
          </span>
        )}
      </div>
    );
  };

  return (
    <aside className="w-full lg:w-[244px] xl:w-[272px] shrink-0 border-r border-slate-800/90 bg-[#0d1119] flex flex-col min-h-0 flex-1 lg:flex-none select-none">
      {/* Instant RAG / Vault Search */}
      <div className="p-2.5 border-b border-slate-800/80">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по Vault (RAG)..."
            className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#090c12] border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500/70 transition"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
              title="Очистить поиск"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Active Context Focus Bar */}
      <div className="px-2.5 py-2 border-b border-slate-800/80 bg-[#0b0f17] space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
            <Layers className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span>
              Фокус:{' '}
              <strong className="text-slate-100">
                {scopePaths.length > 0 ? `${scopePaths.length} зам.` : 'весь Vault'}
              </strong>
            </span>
          </div>

          {scopePaths.length > 0 && (
            <button
              type="button"
              onClick={onClearScope}
              className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-rose-300 cursor-pointer transition"
              title="Сбросить выбранные заметки"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Сбросить</span>
            </button>
          )}
        </div>

        <label className="flex items-center justify-between gap-2 text-[11px] cursor-pointer">
          <span className={scopePaths.length === 0 ? 'text-slate-500' : 'text-slate-300'}>
            Только выбранные
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={scopeOnly}
            onClick={onToggleScopeOnly}
            className={`w-8 h-4 rounded-full transition relative cursor-pointer ${
              scopeOnly ? 'bg-indigo-600' : 'bg-slate-700'
            }`}
          >
            <span
              className={`block w-3 h-3 rounded-full bg-white transition-transform absolute top-0.5 ${
                scopeOnly ? 'translate-x-4.5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </label>
      </div>

      {/* Search Results OR Collapsible Vault Tree */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {query.trim() ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1 text-[10px] uppercase tracking-wider text-slate-500">
              <span>Результаты RAG</span>
              {searching && <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />}
            </div>

            {searchError && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2">
                {searchError}
              </div>
            )}

            {!searching && hits.length === 0 && !searchError && (
              <div className="text-xs text-slate-500 px-2 py-4 text-center">
                Ничего не найдено по запросу «{query}»
              </div>
            )}

            {hits.map((hit) => {
              const fStyle = getFolderColor(hit.note_path);
              return (
                <button
                  key={`${hit.id}-${hit.note_path}`}
                  type="button"
                  onClick={() => onSelectNote(hit.note_path)}
                  className={`w-full text-left p-2 rounded-lg border transition cursor-pointer ${
                    activeNotePath === hit.note_path
                      ? 'bg-indigo-500/15 border-indigo-400/35'
                      : 'bg-slate-900/60 hover:bg-slate-800/80 border-slate-800/80'
                  }`}
                >
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${fStyle.dotClass}`} />
                    <span className="text-xs font-medium text-slate-100 truncate flex-1">
                      {hit.title}
                    </span>
                    {hit.in_scope && (
                      <span className="text-[9px] px-1 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 shrink-0">
                        фокус
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-cyan-300/80 font-mono truncate mb-1">
                    {hit.heading}
                  </div>
                  <p className="text-[11px] text-slate-400 line-clamp-2 leading-snug">
                    {hit.text}
                  </p>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-0.5">
            <div className="px-1.5 py-1 text-[10px] uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span>Заметки и блокноты</span>
            </div>
            {tree.length === 0 ? (
              <div className="text-xs text-slate-500 px-2 py-4 text-center">
                Vault пуст
              </div>
            ) : (
              tree.map((node) => renderNode(node, 0))
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
