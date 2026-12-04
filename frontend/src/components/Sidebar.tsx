import { useEffect, useState } from 'react';
import {
  Check,
  Database,
  FolderPlus,
  Layers,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { searchRag } from '../api';
import type { RagHit, RagStats, TreeNode } from '../types';
import { SearchResultsList } from './sidebar/SearchResultsList';
import { VaultTree } from './sidebar/VaultTree';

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
          <SearchResultsList
            searchQuery={searchQuery}
            searching={searching}
            searchError={searchError}
            hits={hits}
            activeNotePath={activeNotePath}
            activeQueryTagPrefixes={activeQueryTagPrefixes}
            onSelectNote={onSelectNote}
          />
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
                  className="lg:hidden p-1 rounded-md text-slate-500 hover:text-slate-200 hover:bg-slate-800/70 transition cursor-pointer disabled:opacity-50"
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

            <VaultTree
              tree={tree}
              activeNotePath={activeNotePath}
              scopePaths={scopePaths}
              onSelectNote={onSelectNote}
              onToggleScopePath={onToggleScopePath}
              onDeleteNotes={onDeleteNotes}
              onDeleteNotebook={onDeleteNotebook}
            />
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
