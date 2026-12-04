import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cpu,
  Edit3,
  Eye,
  FileText,
  FolderOpen,
  Layers,
  Loader2,
  Network,
  PlusCircle,
  Save,
  Settings,
  X,
} from 'lucide-react';
import type {
  CenterMode,
  GraphData,
  NoteDetail,
  NoteSummary,
} from '../types';
import { getFolderColor } from '../utils/wikilinks';
import { GraphView } from './GraphView';
import { MarkdownRenderer } from './MarkdownRenderer';

interface WorkspaceCenterProps {
  mode: CenterMode;
  onModeChange: (mode: CenterMode) => void;
  activeNote: NoteDetail | null;
  noteLoading: boolean;
  notes: NoteSummary[];
  scopePaths: string[];
  citedPaths: string[];
  graphData: GraphData | null;
  graphLoading: boolean;
  includeSemantic: boolean;
  onToggleSemantic: () => void;
  onRefreshGraph: () => void;
  onOpenNote: (path: string, switchToPreview?: boolean) => void;
  onCloseNote: () => void;
  onSaveNote: (path: string, content: string) => Promise<void>;
  onOfferCreateNote: (target: string) => void;
  onOpenNewNote: () => void;
  onTagClick: (tag: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  sidebarOpen?: boolean;
  chatOpen?: boolean;
  onOpenSidebar?: () => void;
  onOpenChat?: () => void;
}

export function WorkspaceCenter({
  mode,
  onModeChange,
  activeNote,
  noteLoading,
  notes,
  scopePaths,
  citedPaths,
  graphData,
  graphLoading,
  includeSemantic,
  onToggleSemantic,
  onRefreshGraph,
  onOpenNote,
  onCloseNote,
  onSaveNote,
  onOfferCreateNote,
  onOpenNewNote,
  onTagClick,
  onDirtyChange,
  sidebarOpen = true,
  chatOpen = true,
  onOpenSidebar,
  onOpenChat,
}: WorkspaceCenterProps) {
  const [draftContent, setDraftContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [missingLinkTarget, setMissingLinkTarget] = useState<string | null>(null);
  const [showContextRules, setShowContextRules] = useState(false);

  useEffect(() => {
    setDraftContent(activeNote?.content ?? '');
    setMissingLinkTarget(null);
    setSaveFeedback(null);
    setShowContextRules(false);
  }, [activeNote?.path, activeNote?.content]);

  const isDirty = Boolean(activeNote && draftContent !== activeNote.content);
  const noteTitleByPath = useMemo(
    () => new Map(notes.map((n) => [n.path, n.title])),
    [notes]
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  const handleClose = () => {
    onCloseNote();
  };

  const handleSave = async () => {
    if (!activeNote || saving) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      await onSaveNote(activeNote.path, draftContent);
      setSaveFeedback('Сохранено');
      window.setTimeout(() => setSaveFeedback(null), 2000);
    } catch {
      // Error toast is already surfaced by App.tsx
    } finally {
      setSaving(false);
    }
  };

  // Global Cmd/Ctrl+S shortcut in Edit mode
  const saveShortcutRef = useRef<(e: KeyboardEvent) => void>(() => {});
  saveShortcutRef.current = (e: KeyboardEvent) => {
    if (mode === 'edit' && activeNote) {
      e.preventDefault();
      void handleSave();
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        saveShortcutRef.current(e);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleWikilinkClick = (target: string, resolvedPath: string | null) => {
    if (resolvedPath) {
      setMissingLinkTarget(null);
      onOpenNote(resolvedPath, true);
    } else {
      setMissingLinkTarget(target);
    }
  };

  const pathParts = activeNote ? activeNote.path.split('/') : [];
  const folderColor = activeNote ? getFolderColor(activeNote.path) : null;

  return (
    <main className="flex-1 min-w-0 flex flex-col bg-ui-canvas min-h-0">
      {/* Top Mode & Breadcrumb Bar */}
      <div className="min-h-11 shrink-0 border-b border-slate-800/80 bg-ui-header px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
        {/* Left: Breadcrumb & Tags */}
        <div className="flex items-center gap-2 min-w-[180px] flex-1">
          {activeNote ? (
            <>
              <div className="inline-flex items-center gap-1.5 min-w-0 max-w-full px-2 py-1 -ml-1 rounded-lg bg-slate-800/45 border border-slate-800/90">
                <div
                  className="flex items-center gap-1 text-xs text-slate-400 min-w-0 truncate"
                  title={activeNote.path}
                >
                  <FolderOpen
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: folderColor?.hex ?? '#94a3b8' }}
                  />
                  {pathParts.map((part, idx) => {
                    const isLast = idx === pathParts.length - 1;
                    return (
                      <span
                        key={`${part}-${idx}`}
                        className={`inline-flex items-center gap-1 ${
                          isLast ? 'min-w-0' : 'shrink-0'
                        }`}
                      >
                        {idx > 0 && <span className="text-slate-600">/</span>}
                        <span
                          className={`truncate ${
                            isLast ? 'text-slate-100 font-medium' : 'text-slate-400'
                          }`}
                        >
                          {part}
                        </span>
                      </span>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={handleClose}
                  title="Закрыть заметку"
                  aria-label="Закрыть заметку"
                  className="p-0.5 rounded text-slate-500 hover:text-slate-100 hover:bg-slate-700/70 transition cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {activeNote.tags.length > 0 && (
                <div className="hidden 2xl:flex items-center gap-1 shrink-0">
                  {activeNote.tags.slice(0, 3).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => onTagClick(tag)}
                      title={`Искать заметки с тегом #${tag}`}
                      className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-800/90 hover:bg-indigo-500/20 text-slate-300 hover:text-indigo-200 border border-slate-700/70 hover:border-indigo-400/40 transition cursor-pointer shrink-0"
                    >
                      #{tag}
                    </button>
                  ))}
                  {activeNote.tags.length > 3 && (
                    <span className="text-[10px] text-slate-500">
                      +{activeNote.tags.length - 3}
                    </span>
                  )}
                </div>
              )}
            </>
          ) : mode === 'graph' ? (
            <div className="inline-flex items-center gap-1.5 px-2 py-1 -ml-1 rounded-lg bg-slate-800/45 border border-slate-800/90 text-xs text-slate-200">
              <Network className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span className="font-medium">Граф связей Vault</span>
              <button
                type="button"
                onClick={() => onModeChange('preview')}
                title="Закрыть граф"
                aria-label="Закрыть граф"
                className="p-0.5 rounded text-slate-500 hover:text-slate-100 hover:bg-slate-700/70 transition cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <FileText className="w-3.5 h-3.5 text-slate-500" />
              <span>{sidebarOpen ? 'Выберите заметку слева' : 'Нет открытой заметки'}</span>
            </div>
          )}
        </div>

        {/* Right: Mode Switcher */}
        {(activeNote || mode === 'graph') && (
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-ui-input border border-slate-800 text-xs">
              {activeNote && (
                <>
                  <button
                    type="button"
                    onClick={() => onModeChange('preview')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md transition cursor-pointer ${
                      mode === 'preview'
                        ? 'bg-slate-800 text-slate-100 shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Просмотр</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onModeChange('edit')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md transition cursor-pointer ${
                      mode === 'edit'
                        ? 'bg-slate-800 text-slate-100 shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Редактор</span>
                    {isDirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => onModeChange('graph')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md transition cursor-pointer ${
                  mode === 'graph'
                    ? 'bg-indigo-600/80 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Network className="w-3.5 h-3.5" />
                <span>Граф связей</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Missing Wikilink Create Prompt Banner */}
      {missingLinkTarget && mode === 'preview' && (
        <div className="shrink-0 px-4 py-2 bg-amber-500/10 border-b border-amber-500/30 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-amber-200">
            <PlusCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Заметка <strong className="font-mono">[[{missingLinkTarget}]]</strong> пока не существует в Vault.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const target = missingLinkTarget;
                setMissingLinkTarget(null);
                onOfferCreateNote(target);
              }}
              className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 font-medium cursor-pointer transition"
            >
              Создать заметку
            </button>
            <button
              type="button"
              onClick={() => setMissingLinkTarget(null)}
              className="p-1 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Center Body */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        {mode === 'graph' ? (
          <GraphView
            graphData={graphData}
            loading={graphLoading}
            includeSemantic={includeSemantic}
            activeNotePath={activeNote?.path ?? null}
            scopePaths={scopePaths}
            citedPaths={citedPaths}
            onToggleSemantic={onToggleSemantic}
            onRefresh={onRefreshGraph}
            onOpenNote={(path) => onOpenNote(path, true)}
          />
        ) : noteLoading ? (
          <div className="h-full flex items-center justify-center text-slate-400 text-xs gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
            <span>Загрузка заметки...</span>
          </div>
        ) : !activeNote ? (
          <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center">
              <Layers className="w-6 h-6 text-indigo-400" />
            </div>
            <div className="space-y-1 max-w-sm">
              <h3 className="text-sm font-semibold text-slate-200">Нет открытой заметки</h3>
              <p className="text-xs text-slate-400">
                Выберите заметку в левой панели, откройте Граф связей или создайте новую заметку.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {!sidebarOpen && onOpenSidebar && (
                <button
                  type="button"
                  onClick={onOpenSidebar}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 cursor-pointer transition"
                >
                  Блокноты
                </button>
              )}
              <button
                type="button"
                onClick={onOpenNewNote}
                className="px-3 py-1.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-xs font-medium text-white cursor-pointer transition"
              >
                + Новая заметка
              </button>
              <button
                type="button"
                onClick={() => onModeChange('graph')}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 cursor-pointer transition"
              >
                Открыть граф
              </button>
              {!chatOpen && onOpenChat && (
                <button
                  type="button"
                  onClick={onOpenChat}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600/85 hover:bg-indigo-500 text-xs font-medium text-white cursor-pointer transition"
                >
                  Открыть чат
                </button>
              )}
            </div>
          </div>
        ) : mode === 'edit' ? (
          <div className="h-full flex flex-col">
            {/* Editor Toolbar */}
            <div className="px-4 py-2 border-b border-slate-800/80 bg-ui-panel flex items-center justify-between gap-2 shrink-0">
              <div className="text-[11px] text-slate-400 flex items-center gap-2">
                <span className="font-mono text-slate-300">{activeNote.path}</span>
                <span>·</span>
                <span>
                  {draftContent
                    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
                    .split(/\s+/)
                    .filter(Boolean).length}{' '}
                  слов
                </span>
                {isDirty && (
                  <span className="text-amber-300 text-[11px]">• не сохранено</span>
                )}
                {saveFeedback && (
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <Check className="w-3 h-3" />
                    {saveFeedback}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || !isDirty}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-xs font-medium text-white cursor-pointer transition"
                title="Сохранить (Cmd/Ctrl + S)"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>Сохранить</span>
                <kbd className="hidden sm:inline text-[10px] opacity-75 bg-indigo-700/70 px-1 rounded">
                  ⌘S
                </kbd>
              </button>
            </div>

            <textarea
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              spellCheck={false}
              className="flex-1 w-full bg-ui-input text-slate-100 font-mono text-[length:var(--ui-chat-size)] leading-relaxed p-5 focus:outline-none resize-none"
              placeholder="# Заголовок заметки..."
            />
          </div>
        ) : (
          /* Preview Mode */
          <div className="h-full overflow-y-auto px-6 py-5">
            <div className="max-w-[var(--ui-reading-max-w)] mx-auto space-y-6">
              {/* Note Metadata Header */}
              <div className="border-b border-slate-800/80 pb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeNote.tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => onTagClick(tag)}
                      title={`Искать заметки с тегом #${tag}`}
                      className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800/80 hover:bg-indigo-500/20 text-slate-300 hover:text-indigo-200 border border-slate-700/70 hover:border-indigo-400/40 transition cursor-pointer"
                    >
                      #{tag}
                    </button>
                  ))}
                  {activeNote.path.endsWith('_context.md') && (
                    <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/35">
                      <Settings className="w-3 h-3" />
                      Правила блокнота (_context.md)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {activeNote.author_model && (
                    <span
                      title={`Составлено моделью: ${activeNote.author_model}`}
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-200 border border-cyan-500/30 font-mono max-w-[260px]"
                    >
                      <Cpu className="w-3 h-3 text-cyan-400 shrink-0" />
                      <span className="truncate">{activeNote.author_model}</span>
                    </span>
                  )}
                  <span className="text-[11px] text-slate-500">
                    {activeNote.word_count} слов
                  </span>
                </div>
              </div>

              {/* Markdown Body */}
              <MarkdownRenderer
                content={activeNote.body || activeNote.content}
                notes={notes}
                onWikilinkClick={handleWikilinkClick}
              />

              {/* Backlinks, Outgoing Links & _context.md Footer */}
              <div className="pt-5 border-t border-slate-800/80 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Backlinks */}
                  <div className="rounded-xl bg-ui-header border border-slate-800/90 p-3">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300 mb-2">
                      <ArrowLeft className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Обратные ссылки ({activeNote.backlinks.length})</span>
                    </div>
                    {activeNote.backlinks.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Пока ни одна заметка не ссылается сюда
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {activeNote.backlinks.map((bl) => (
                          <button
                            key={bl.path}
                            type="button"
                            onClick={() => onOpenNote(bl.path, true)}
                            className="px-2 py-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-[11px] text-emerald-200 transition cursor-pointer truncate max-w-full text-left"
                            title={bl.path}
                          >
                            {bl.title}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Outgoing Links */}
                  <div className="rounded-xl bg-ui-header border border-slate-800/90 p-3">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300 mb-2">
                      <ArrowRight className="w-3.5 h-3.5 text-violet-400" />
                      <span>Исходящие ссылки ({activeNote.outgoing_links.length})</span>
                    </div>
                    {activeNote.outgoing_links.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        Нет [[wikilinks]] в этой заметке
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {activeNote.outgoing_links.map((ol) => {
                          const label =
                            ol.title ||
                            (ol.resolved_path ? noteTitleByPath.get(ol.resolved_path) : undefined) ||
                            ol.raw;
                          return (
                            <button
                              key={ol.resolved_path ?? ol.raw}
                              type="button"
                              onClick={() => handleWikilinkClick(ol.raw, ol.resolved_path)}
                              className={`px-2 py-1 rounded-md border text-[11px] transition cursor-pointer truncate max-w-full text-left ${
                                ol.resolved_path
                                  ? 'bg-violet-500/10 hover:bg-violet-500/20 border-violet-500/30 text-violet-200'
                                  : 'bg-slate-900 border-dashed border-slate-700 text-slate-400 hover:text-amber-200 hover:border-amber-500/40'
                              }`}
                              title={
                                ol.resolved_path ??
                                `Не найдена — нажмите, чтобы создать «${ol.raw}»`
                              }
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Active _context.md Indicator */}
                {activeNote.notebook_context.context_files.length > 0 && (
                  <div className="rounded-xl bg-amber-500/5 border border-amber-500/25 p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-amber-200">
                        <Settings className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="font-medium">Активный контекст блокнота:</span>
                        <div className="flex flex-wrap gap-1">
                          {activeNote.notebook_context.context_files.map((cf) => (
                            <button
                              key={cf}
                              type="button"
                              onClick={() => onOpenNote(cf, true)}
                              className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 font-mono text-[10px] text-amber-200 cursor-pointer"
                            >
                              {cf}
                            </button>
                          ))}
                        </div>
                      </div>
                      {activeNote.notebook_context.rules_text && (
                        <button
                          type="button"
                          onClick={() => setShowContextRules((v) => !v)}
                          className="text-[11px] text-amber-300/80 hover:text-amber-200 underline cursor-pointer"
                        >
                          {showContextRules ? 'Скрыть правила' : 'Показать правила'}
                        </button>
                      )}
                    </div>
                    {showContextRules && activeNote.notebook_context.rules_text && (
                      <pre className="text-[11px] font-mono text-slate-300 bg-ui-input border border-slate-800 rounded-lg p-2.5 whitespace-pre-wrap overflow-x-auto">
                        {activeNote.notebook_context.rules_text}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
