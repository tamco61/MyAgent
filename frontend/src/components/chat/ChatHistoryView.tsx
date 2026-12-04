import { useMemo } from 'react';
import { Check, Pencil, Search, Trash2, X } from 'lucide-react';
import type { ChatSession } from '../../types';
import { getFolderColor } from '../../utils/wikilinks';

function formatRelativeTime(tsSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - tsSec));
  if (diff < 60) return 'только что';
  const mins = Math.floor(diff / 60);
  if (mins < 60) return `${mins} мин`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ч`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} д`;
  return new Date(tsSec * 1000).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
  });
}

interface ChatHistoryViewProps {
  sessions: ChatSession[];
  activeSessionId: string | null;
  deletingSessionIds: string[];
  activeNotebook: string;
  expanded: boolean;
  isStreaming: boolean;
  historyQuery: string;
  historyFilter: 'all' | 'notebook';
  editingSessionId: string | null;
  editingTitle: string;
  onHistoryQueryChange: (q: string) => void;
  onHistoryFilterChange: (filter: 'all' | 'notebook') => void;
  onStartRename: (sessionId: string, currentTitle: string) => void;
  onEditingTitleChange: (title: string) => void;
  onCancelRename: () => void;
  onSubmitRename: (sessionId: string) => Promise<void>;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
}

export function ChatHistoryView({
  sessions,
  activeSessionId,
  deletingSessionIds,
  activeNotebook,
  expanded,
  isStreaming,
  historyQuery,
  historyFilter,
  editingSessionId,
  editingTitle,
  onHistoryQueryChange,
  onHistoryFilterChange,
  onStartRename,
  onEditingTitleChange,
  onCancelRename,
  onSubmitRename,
  onSelectSession,
  onDeleteSession,
}: ChatHistoryViewProps) {
  const activeNotebookCount = useMemo(
    () =>
      activeNotebook
        ? sessions.filter((s) => (s.notebook ?? '') === activeNotebook).length
        : 0,
    [sessions, activeNotebook]
  );

  const groupedHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    const filtered = sessions.filter((s) => {
      const nb = s.notebook ?? '';
      if (historyFilter === 'notebook' && activeNotebook && nb !== activeNotebook) {
        return false;
      }
      if (!q) return true;
      return s.title.toLowerCase().includes(q) || nb.toLowerCase().includes(q);
    });

    const buckets = new Map<string, ChatSession[]>();
    for (const s of filtered) {
      const key = s.notebook ?? '';
      const arr = buckets.get(key) ?? [];
      arr.push(s);
      buckets.set(key, arr);
    }

    const keys = Array.from(buckets.keys()).sort((a, b) => {
      if (a === activeNotebook && activeNotebook) return -1;
      if (b === activeNotebook && activeNotebook) return 1;
      if (a === '' && b !== '') return 1;
      if (b === '' && a !== '') return -1;
      return a.localeCompare(b);
    });

    return keys.map((key) => ({
      notebook: key,
      items: buckets.get(key) ?? [],
    }));
  }, [sessions, historyQuery, historyFilter, activeNotebook]);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* History Search & Filter */}
      <div className="p-3 border-b border-slate-800/70 bg-ui-panel">
        <div className={expanded ? 'max-w-3xl mx-auto w-full space-y-2' : 'w-full space-y-2'}>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={historyQuery}
              onChange={(e) => onHistoryQueryChange(e.target.value)}
              placeholder="Поиск по диалогам..."
              className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-ui-input border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500/70 transition"
            />
            {historyQuery && (
              <button
                type="button"
                onClick={() => onHistoryQueryChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {activeNotebook && (
            <div className="flex items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => onHistoryFilterChange('notebook')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                  historyFilter === 'notebook'
                    ? 'bg-indigo-500/18 border-indigo-400/45 text-indigo-100'
                    : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${getFolderColor(activeNotebook).dotClass}`}
                />
                <span className="truncate max-w-[150px]">{activeNotebook}</span>
                <span className="text-[10px] opacity-75 tabular-nums">{activeNotebookCount}</span>
              </button>
              <button
                type="button"
                onClick={() => onHistoryFilterChange('all')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                  historyFilter === 'all'
                    ? 'bg-indigo-500/18 border-indigo-400/45 text-indigo-100'
                    : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>Все</span>
                <span className="text-[10px] opacity-75 tabular-nums">{sessions.length}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Grouped Sessions List */}
      <div className="flex-1 overflow-y-auto p-3">
        <div className={expanded ? 'max-w-3xl mx-auto w-full space-y-4' : 'w-full space-y-4'}>
          {groupedHistory.length === 0 ? (
            <div className="text-xs text-slate-500 text-center py-8">
              {historyQuery ? 'Диалоги не найдены' : 'В этом блокноте пока нет диалогов'}
            </div>
          ) : (
            groupedHistory.map((group) => {
              const nb = group.notebook;
              const dotClass = nb ? getFolderColor(nb).dotClass : 'bg-slate-500';
              return (
                <div key={nb || '__general'} className="space-y-1.5">
                  <div className="px-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
                    <span className="flex items-center gap-1.5 truncate">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
                      <span className="truncate">{nb || 'Общие'}</span>
                    </span>
                    <span className="tabular-nums">{group.items.length}</span>
                  </div>

                  <div className="space-y-1">
                    {group.items.map((s) => {
                      const isCurrent = s.id === activeSessionId;
                      const isEditing = editingSessionId === s.id;
                      const msgCount = s.message_count ?? 0;

                      return (
                        <div
                          key={s.id}
                          className={`group rounded-xl border px-2.5 py-2 transition ${
                            isCurrent
                              ? 'bg-indigo-500/12 border-indigo-400/35'
                              : 'bg-slate-900/45 hover:bg-slate-800/60 border-slate-800/70'
                          }`}
                        >
                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void onSubmitRename(s.id);
                              }}
                              className="flex items-center gap-1"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={editingTitle}
                                onChange={(e) => onEditingTitleChange(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') onCancelRename();
                                }}
                                className="flex-1 min-w-0 px-2 py-1 rounded bg-ui-input border border-indigo-500/60 text-xs text-slate-100 focus:outline-none"
                              />
                              <button
                                type="submit"
                                className="p-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
                                title="Сохранить"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={onCancelRename}
                                className="p-1 rounded text-slate-400 hover:text-slate-100 cursor-pointer"
                                title="Отмена"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </form>
                          ) : (
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onSelectSession(s.id)}
                                className="flex-1 min-w-0 text-left cursor-pointer space-y-0.5"
                              >
                                <div className="text-xs font-medium text-slate-100 truncate">
                                  {s.title}
                                </div>
                                <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                                  <span>{msgCount} сообщ.</span>
                                  <span>·</span>
                                  <span>{formatRelativeTime(s.updated_at)}</span>
                                </div>
                              </button>

                              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onStartRename(s.id, s.title);
                                  }}
                                  title="Переименовать"
                                  className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-700/60 cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteSession(s.id);
                                  }}
                                  disabled={isStreaming || deletingSessionIds.includes(s.id)}
                                  title="Удалить диалог"
                                  className="p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-slate-700/60 disabled:opacity-30 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
