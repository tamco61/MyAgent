import { useEffect, useState } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Database,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { searchRag } from '../api';
import type { RagHit, RagStats, TreeFolderNode, TreeNode } from '../types';
import { getFolderColor } from '../utils/wikilinks';

interface SidebarProps {
  tree: TreeNode[];
  activeNotePath: string | null;
  scopePaths: string[];
  scopeOnly: boolean;
  searchQuery: string;
  allTags: Array<{ tag: string; count: number }>;
  ragStats: RagStats | null;
  syncing: boolean;
  onSearchQueryChange: (q: string) => void;
  onSelectNote: (path: string) => void;
  onToggleScopePath: (path: string) => void;
  onToggleScopeOnly: () => void;
  onClearScope: () => void;
  onSyncVault: () => Promise<void>;
  onDeleteNotes: (paths: string[]) => Promise<void>;
  onCreateNotebook: (path: string) => Promise<void>;
  onDeleteNotebook: (path: string) => Promise<void>;
}

function countFilesInFolder(node: TreeFolderNode): number {
  let count = 0;
  for (const child of node.children) {
    if (child.type === 'file') count += 1;
    else count += countFilesInFolder(child);
  }
  return count;
}

const RU_VOWELS = new Set('аеёийоуыьэюя'.split(''));

function extractQueryMatchTerms(query: string): string[] {
  const rawTokens = query.toLowerCase().match(/[a-zа-яё0-9_]{2,}/giu) ?? [];
  const terms: string[] = [];
  for (const t of rawTokens) {
    terms.push(t);
    if (t.length >= 5 && /^[а-яё]+$/u.test(t) && RU_VOWELS.has(t[t.length - 1])) {
      terms.push(t.slice(0, -1));
    }
  }
  return Array.from(new Set(terms));
}

function buildSnippet(text: string, query: string, maxLen = 170): { text: string; terms: string[] } {
  const clean = text
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[^\n]*\n?|```/g, ' '))
    .replace(/^[#>*\-\s]+/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return { text: '', terms: [] };

  const terms = extractQueryMatchTerms(query);
  const low = clean.toLowerCase();

  let bestIdx = -1;
  for (const term of terms) {
    const idx = low.indexOf(term);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }

  let start = 0;
  if (bestIdx > 45) {
    start = bestIdx - 45;
    if (!/\s/.test(clean[start - 1])) {
      const nextWs = clean.indexOf(' ', start);
      if (nextWs !== -1 && nextWs < bestIdx) {
        start = nextWs + 1;
      }
    }
  }

  let end = Math.min(clean.length, start + maxLen);
  if (end < clean.length) {
    const lastWs = clean.lastIndexOf(' ', end);
    if (lastWs > start + Math.floor(maxLen * 0.5)) {
      end = lastWs;
    }
  }

  let out = clean.slice(start, end).trim();
  if (start > 0) out = `…${out}`;
  if (end < clean.length) out = `${out}…`;
  return { text: out, terms };
}

function renderHighlightedSnippet(snippet: string, terms: string[]) {
  if (!snippet || terms.length === 0) return snippet;
  const escaped = [...terms]
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return snippet;
  const re = new RegExp(`(${escaped.join('|')})`, 'giu');
  const parts = snippet.split(re);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="bg-indigo-500/30 text-indigo-100 rounded px-0.5">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export function Sidebar({
  tree,
  activeNotePath,
  scopePaths,
  scopeOnly,
  searchQuery,
  allTags,
  ragStats,
  syncing,
  onSearchQueryChange,
  onSelectNote,
  onToggleScopePath,
  onToggleScopeOnly,
  onClearScope,
  onSyncVault,
  onDeleteNotes,
  onCreateNotebook,
  onDeleteNotebook,
}: SidebarProps) {
  const [hits, setHits] = useState<RagHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [creatingNotebook, setCreatingNotebook] = useState(false);
  const [newNotebookName, setNewNotebookName] = useState('');
  const [notebookSubmitting, setNotebookSubmitting] = useState(false);
  const [notebookError, setNotebookError] = useState<string | null>(null);

  useEffect(() => {
    setConfirmBulkDelete(false);
  }, [scopePaths.length]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || q === '#') {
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
  }, [searchQuery, scopePaths, scopeOnly]);

  const toggleFolder = (path: string) => {
    setCollapsed((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const handleCreateNotebookSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newNotebookName.trim();
    if (!clean || notebookSubmitting) return;
    setNotebookSubmitting(true);
    setNotebookError(null);
    try {
      await onCreateNotebook(clean);
      setNewNotebookName('');
      setCreatingNotebook(false);
    } catch (err) {
      setNotebookError(err instanceof Error ? err.message : 'Не удалось создать блокнот');
    } finally {
      setNotebookSubmitting(false);
    }
  };

  const scopeSet = new Set(scopePaths);

  const renderNode = (node: TreeNode, depth = 0) => {
    if (node.type === 'folder') {
      const isCollapsed = Boolean(collapsed[node.path]);
      const folderStyle = getFolderColor(node.path);
      const count = countFilesInFolder(node);

      return (
        <div key={node.path}>
          <div
            style={{ paddingLeft: `${8 + depth * 12}px` }}
            className="group pr-1.5 py-1 flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-slate-800/50 rounded-md transition"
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

  const formatHashtagToken = (tag: string) => (/\s/.test(tag) ? `#"${tag}"` : `#${tag}`);

  const tagTriggerMatch = searchQuery.match(/(?:^|\s)#(?:"([^"]*)|([A-Za-zА-Яа-яЁё0-9_/-]*))$/u);
  const tagSuggestions = (() => {
    if (!tagTriggerMatch) return [];
    const prefix = (tagTriggerMatch[1] ?? tagTriggerMatch[2] ?? '').toLowerCase();
    const exactOrStarts = allTags.filter((t) =>
      prefix ? t.tag.toLowerCase().startsWith(prefix) : true
    );
    const contains = prefix
      ? allTags.filter(
          (t) => !t.tag.toLowerCase().startsWith(prefix) && t.tag.toLowerCase().includes(prefix)
        )
      : [];
    const combined = [...exactOrStarts, ...contains];
    // Hide suggestion bar if user already typed an exact complete tag
    if (
      prefix &&
      combined.length === 1 &&
      combined[0].tag.toLowerCase() === prefix
    ) {
      return [];
    }
    return combined.slice(0, 8);
  })();

  const applySuggestedTag = (tag: string) => {
    const next = searchQuery.replace(
      /#(?:"[^"]*|[A-Za-zА-Яа-яЁё0-9_/-]*)$/u,
      formatHashtagToken(tag)
    );
    onSearchQueryChange(next);
  };

  const activeQueryTagPrefixes = Array.from(
    searchQuery.toLowerCase().matchAll(/(?:^|\s)#(?:"([^"]+)"|([A-Za-zА-Яа-яЁё0-9_/-]+))/gu)
  ).map((m) => (m[1] ?? m[2] ?? '').trim());

  return (
    <aside className="w-full flex-1 min-w-0 border-r border-slate-800/90 bg-[#0d1119] flex flex-col min-h-0 select-none">
      {/* Instant RAG / Vault Search */}
      <div className="h-11 shrink-0 px-2.5 border-b border-slate-800/80 flex items-center">
        <div className="relative w-full">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Поиск по Vault или #тег..."
            className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#090c12] border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500/70 transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchQueryChange('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
              title="Очистить поиск"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {tagSuggestions.length > 0 && (
        <div className="px-2.5 py-1.5 border-b border-slate-800/80 bg-[#0b0f17] flex flex-wrap gap-1">
          {tagSuggestions.map((item) => (
            <button
              key={item.tag}
              type="button"
              onClick={() => applySuggestedTag(item.tag)}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-500/12 hover:bg-indigo-500/25 border border-indigo-400/25 text-[10px] text-indigo-200 transition cursor-pointer"
            >
              <span>#{item.tag}</span>
              <span className="text-[9px] text-indigo-300/70 tabular-nums">{item.count}</span>
            </button>
          ))}
        </div>
      )}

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

        <label
          className={`flex items-center justify-between gap-2 text-[11px] ${
            scopePaths.length === 0 ? 'cursor-not-allowed' : 'cursor-pointer'
          }`}
        >
          <span className={scopePaths.length === 0 ? 'text-slate-500' : 'text-slate-300'}>
            Только выбранные
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={scopeOnly}
            disabled={scopePaths.length === 0}
            onClick={onToggleScopeOnly}
            className={`w-8 h-4 rounded-full transition relative disabled:opacity-45 disabled:cursor-not-allowed ${
              scopePaths.length > 0 ? 'cursor-pointer' : ''
            } ${scopeOnly && scopePaths.length > 0 ? 'bg-indigo-600' : 'bg-slate-700'}`}
          >
            <span
              className={`block w-3 h-3 rounded-full bg-white transition-transform absolute top-0.5 ${
                scopeOnly && scopePaths.length > 0 ? 'translate-x-4.5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </label>

        {scopePaths.length > 0 && (
          confirmBulkDelete ? (
            <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-md bg-rose-500/15 border border-rose-500/40 text-[11px]">
              <span className="text-rose-200 truncate">
                Удалить {scopePaths.length} зам. в корзину?
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={async () => {
                    if (deleting) return;
                    setDeleting(true);
                    try {
                      await onDeleteNotes(scopePaths);
                      setConfirmBulkDelete(false);
                    } finally {
                      setDeleting(false);
                    }
                  }}
                  className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[10px] font-medium cursor-pointer"
                >
                  {deleting ? '...' : 'Да'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(false)}
                  className="p-0.5 text-slate-300 hover:text-white cursor-pointer"
                  title="Отмена"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmBulkDelete(true)}
              className="bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-[11px] rounded-md px-2 py-1 w-full flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Trash2 className="w-3 h-3 shrink-0" />
              <span>Удалить выбранные ({scopePaths.length})</span>
            </button>
          )
        )}
      </div>

      {/* Search Results OR Collapsible Vault Tree */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {searchQuery.trim() && searchQuery.trim() !== '#' ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between px-1 text-[10px] uppercase tracking-wider text-slate-500">
              <span>{searchQuery.includes('#') ? 'Поиск по тегам и RAG' : 'Результаты RAG'}</span>
              {searching && <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />}
            </div>

            {searchError && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2">
                {searchError}
              </div>
            )}

            {!searching && hits.length === 0 && !searchError && (
              <div className="text-xs text-slate-500 px-2 py-4 text-center">
                Ничего не найдено по запросу «{searchQuery}»
              </div>
            )}

            {hits.map((hit) => {
              const fStyle = getFolderColor(hit.note_path);
              let displayHeading = hit.heading.trim();
              const titleTrim = hit.title.trim();
              const titlePrefix = `${titleTrim} > `;
              if (displayHeading.toLowerCase().startsWith(titlePrefix.toLowerCase())) {
                displayHeading = displayHeading.slice(titlePrefix.length).trim();
              }
              if (displayHeading.toLowerCase() === titleTrim.toLowerCase()) {
                displayHeading = '';
              }
              const textOnlyQuery = searchQuery
                .replace(/(?:^|\s)#(?:"[^"]*"|[A-Za-zА-Яа-яЁё0-9_/-]+)/gu, ' ')
                .trim();
              const snippet = buildSnippet(hit.text, textOnlyQuery || searchQuery);
              const showHitTags = Boolean(hit.tags?.length) && searchQuery.includes('#');
              return (
                <button
                  key={`${hit.id}-${hit.note_path}`}
                  type="button"
                  onClick={() => onSelectNote(hit.note_path)}
                  className={`block w-full text-left p-2 rounded-lg border transition cursor-pointer overflow-hidden ${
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
                  {displayHeading && (
                    <div className="text-[10px] text-cyan-300/80 font-mono truncate mb-1">
                      {displayHeading}
                    </div>
                  )}
                  <p className="text-[11px] text-slate-400 line-clamp-2 leading-snug break-words">
                    {renderHighlightedSnippet(snippet.text, snippet.terms)}
                  </p>
                  {showHitTags && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {hit.tags!.slice(0, 4).map((t) => {
                        const matched = activeQueryTagPrefixes.some((p) =>
                          t.toLowerCase().startsWith(p)
                        );
                        return (
                          <span
                            key={t}
                            className={`text-[9px] px-1.5 py-0.2 rounded-full border ${
                              matched
                                ? 'bg-indigo-500/25 border-indigo-400/45 text-indigo-100'
                                : 'bg-slate-800/80 border-slate-700/70 text-slate-400'
                            }`}
                          >
                            #{t}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-0.5">
            <div className="px-1.5 py-1 text-[10px] uppercase tracking-wider text-slate-500 flex items-center justify-between">
              <span>Заметки и блокноты</span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setCreatingNotebook((v) => !v);
                    setNotebookError(null);
                  }}
                  title="Новый блокнот"
                  aria-label="Новый блокнот"
                  className="p-1 rounded-md text-slate-500 hover:text-emerald-300 hover:bg-slate-800/70 transition cursor-pointer"
                >
                  <FolderPlus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void onSyncVault()}
                  disabled={syncing}
                  title="Синхронизировать с диском (дерево файлов, RAG и граф)"
                  aria-label="Синхронизировать с диском"
                  className="p-1 rounded-md text-slate-500 hover:text-slate-200 hover:bg-slate-800/70 transition cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin text-cyan-400' : ''}`} />
                </button>
              </div>
            </div>

            {creatingNotebook && (
              <form onSubmit={(e) => void handleCreateNotebookSubmit(e)} className="px-1 pb-1.5 space-y-1">
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    autoFocus
                    value={newNotebookName}
                    onChange={(e) => setNewNotebookName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setCreatingNotebook(false);
                        setNotebookError(null);
                      }
                    }}
                    placeholder="Название блокнота..."
                    className="flex-1 min-w-0 px-2 py-1 rounded-md bg-[#090c12] border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    disabled={notebookSubmitting || !newNotebookName.trim()}
                    title="Создать блокнот"
                    className="p-1 rounded-md bg-emerald-600/80 hover:bg-emerald-500 disabled:opacity-40 text-white cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingNotebook(false);
                      setNotebookError(null);
                    }}
                    title="Отмена"
                    className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                {notebookError && (
                  <div className="text-[10px] text-rose-300 px-1">{notebookError}</div>
                )}
              </form>
            )}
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

      {/* Footer: RAG Stats */}
      <div className="shrink-0 px-2.5 py-2 border-t border-slate-800/80 bg-[#0b0f17] flex items-center justify-between gap-2 text-[11px] text-slate-400">
        <div className="flex items-center gap-1.5 min-w-0 truncate" title="Проиндексировано в локальном RAG">
          <Database className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="truncate">
            <strong className="text-slate-200 font-semibold">{ragStats?.notes_count ?? '—'}</strong>{' '}
            зам. ·{' '}
            <strong className="text-slate-200 font-semibold">{ragStats?.chunks_count ?? '—'}</strong>{' '}
            чанк.
          </span>
        </div>
        {ragStats?.embedding_backend && (
          <span className="shrink-0 px-1.5 py-0.2 rounded bg-slate-800/90 text-slate-400 font-mono text-[10px] border border-slate-700/60">
            {ragStats.embedding_backend}
          </span>
        )}
      </div>
    </aside>
  );
}
