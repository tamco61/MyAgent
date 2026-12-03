import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Globe,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ChatSession,
  NoteSummary,
  ProviderStatus,
  ProviderUpdatePayload,
  SkillDef,
  SpecializationState,
} from '../types';
import { getFolderColor, suggestPathFromTitle } from '../utils/wikilinks';
import { SkillIcon } from '../utils/skillIcons';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ProviderSelector } from './ProviderSelector';

interface ChatPanelProps {
  sessions: ChatSession[];
  activeSessionId: string | null;
  messages: ChatMessage[];
  isStreaming: boolean;
  provider: ProviderStatus | null;
  specialization: SpecializationState;
  allSkills: SkillDef[];
  pinnedSkills: string[];
  enableWeb: boolean;
  activeNotePath: string | null;
  activeNotebook: string;
  notes: NoteSummary[];
  folders: string[];
  expanded?: boolean;
  onUpdateProvider: (payload: ProviderUpdatePayload) => Promise<void>;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: () => void;
  onUpdateSession: (sessionId: string, payload: { title?: string; notebook?: string }) => Promise<void>;
  onDeleteSession: (sessionId: string) => void;
  onTogglePinSkill: (skillId: string) => void;
  onClearPinnedSkills: () => void;
  onCreateRole: () => void;
  onEditRole: (role: SkillDef) => void;
  onToggleWeb: () => void;
  onSendMessage: (text: string) => Promise<void>;
  onStopStreaming: () => void;
  onOpenNote: (path: string) => void;
  onWikilinkClick: (target: string, resolvedPath: string | null) => void;
  onSaveToNote: (payload: {
    path: string;
    content: string;
    heading?: string | null;
  }) => Promise<string>;
}

function suggestHeadingFromContent(content: string): string {
  const firstLine = content
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').replace(/[*_`]/g, '').trim())
    .find((l) => l.length > 4);
  if (!firstLine) return 'Инсайт из диалога';
  return firstLine.slice(0, 48);
}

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

function ToolTraceAccordion({ toolCalls }: { toolCalls: ChatMessage['tool_calls'] }) {
  const hasRunning = toolCalls.some((t) => t.status === 'running');
  const [open, setOpen] = useState(hasRunning);

  useEffect(() => {
    if (hasRunning) setOpen(true);
  }, [hasRunning]);

  const runningTool = toolCalls.find((t) => t.status === 'running');

  return (
    <div className="rounded-lg bg-slate-900/70 border border-slate-800/70 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 transition cursor-pointer"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {hasRunning ? (
            <Loader2 className="w-3 h-3 animate-spin text-cyan-400 shrink-0" />
          ) : (
            <Wrench className="w-3 h-3 text-slate-400 shrink-0" />
          )}
          <span className="font-medium truncate">
            Шаги агента · {toolCalls.length}
          </span>
          {runningTool && (
            <span className="text-[10px] font-mono text-cyan-300 truncate">
              {runningTool.name}...
            </span>
          )}
        </div>
        {open ? (
          <ChevronDown className="w-3 h-3 text-slate-500 shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-slate-500 shrink-0" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-800/70 divide-y divide-slate-800/50 max-h-56 overflow-y-auto">
          {toolCalls.map((tc, idx) => (
            <div key={`${tc.call_id}-${idx}`} className="px-2.5 py-2 text-[11px] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-medium text-indigo-300 truncate">
                  {tc.name}
                </span>
                <span
                  className={`text-[10px] px-1.5 rounded-full border shrink-0 ${
                    tc.status === 'running'
                      ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                      : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {tc.status === 'running' ? 'выполняется' : 'готово'}
                </span>
              </div>
              {tc.arguments && (
                <div className="font-mono text-[10px] text-slate-400 bg-[#090c12] rounded px-2 py-1 overflow-x-auto whitespace-pre-wrap break-all">
                  {tc.arguments}
                </div>
              )}
              {tc.output_preview && (
                <div className="font-mono text-[10px] text-slate-400/90 bg-[#070a0f] border border-slate-800/60 rounded px-2 py-1 max-h-24 overflow-y-auto whitespace-pre-wrap break-words">
                  {tc.output_preview}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SaveToNotePopover({
  messageContent,
  activeNotePath,
  folders,
  onSave,
  onOpenNote,
  onClose,
}: {
  messageContent: string;
  activeNotePath: string | null;
  folders: string[];
  onSave: (payload: { path: string; content: string; heading?: string | null }) => Promise<string>;
  onOpenNote: (path: string) => void;
  onClose: () => void;
}) {
  const [targetMode, setTargetMode] = useState<'active' | 'new'>(
    activeNotePath ? 'active' : 'new'
  );
  const [folder, setFolder] = useState(() =>
    activeNotePath && activeNotePath.includes('/') ? activeNotePath.split('/')[0] : ''
  );
  const [noteTitle, setNoteTitle] = useState(() => suggestHeadingFromContent(messageContent));
  const [heading, setHeading] = useState('Выжимка из диалога');
  const [saving, setSaving] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const targetPath =
        targetMode === 'active' && activeNotePath
          ? activeNotePath
          : suggestPathFromTitle(noteTitle || 'Dialog_Insight', folder);

      const finalPath = await onSave({
        path: targetPath,
        content: messageContent,
        heading: heading.trim() || null,
      });
      setSavedPath(finalPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  };

  if (savedPath) {
    return (
      <div className="mt-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 text-emerald-200 min-w-0">
          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">
            Сохранено в <span className="font-mono">{savedPath}</span>
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onOpenNote(savedPath)}
            className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-100 text-[11px] cursor-pointer"
          >
            Открыть
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSave}
      className="mt-2 rounded-xl bg-[#0e131d] border border-slate-700/80 p-3 space-y-2.5 text-xs"
    >
      <div className="flex items-center justify-between">
        <span className="font-medium text-slate-200">Сохранить ответ в заметку</span>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          disabled={!activeNotePath}
          onClick={() => setTargetMode('active')}
          className={`px-2 py-1.5 rounded-lg border text-[11px] text-left truncate transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            targetMode === 'active'
              ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-100'
              : 'bg-slate-900 border-slate-800 text-slate-400'
          }`}
          title={activeNotePath || 'Сначала откройте заметку'}
        >
          В открытую заметку
        </button>
        <button
          type="button"
          onClick={() => setTargetMode('new')}
          className={`px-2 py-1.5 rounded-lg border text-[11px] text-left transition cursor-pointer ${
            targetMode === 'new'
              ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-100'
              : 'bg-slate-900 border-slate-800 text-slate-400'
          }`}
        >
          Новая заметка
        </button>
      </div>

      {targetMode === 'active' && activeNotePath ? (
        <div className="text-[11px] font-mono text-slate-300 bg-[#090c12] border border-slate-800 rounded px-2.5 py-1.5 truncate">
          → {activeNotePath}
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex gap-1.5">
            {folders.length > 0 && (
              <select
                value={folder === '' ? '' : folders.includes(folder) ? folder : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') setFolder(e.target.value);
                }}
                className="px-2 py-1.5 rounded-lg bg-[#090c12] border border-slate-700/80 text-[11px] text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="">Корень Vault</option>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
                <option value="__custom__">Другая...</option>
              </select>
            )}
            <input
              type="text"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="Папка (необязательно)"
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#090c12] border border-slate-700/80 text-[11px] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <input
            type="text"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Название заметки"
            className="w-full px-2.5 py-1.5 rounded-lg bg-[#090c12] border border-slate-700/80 text-[11px] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
      )}

      <div>
        <input
          type="text"
          value={heading}
          onChange={(e) => setHeading(e.target.value)}
          placeholder="Заголовок секции (необязательно)"
          className="w-full px-2.5 py-1.5 rounded-lg bg-[#090c12] border border-slate-700/80 text-[11px] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
        />
      </div>

      {error && <div className="text-[11px] text-rose-300">{error}</div>}

      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1 rounded-md text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          Отмена
        </button>
        <button
          type="submit"
          disabled={saving}
          className="px-3 py-1 rounded-md text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer"
        >
          {saving ? 'Сохраняю...' : 'Сохранить'}
        </button>
      </div>
    </form>
  );
}

export function ChatPanel({
  sessions,
  activeSessionId,
  messages,
  isStreaming,
  provider,
  specialization,
  allSkills,
  pinnedSkills,
  enableWeb,
  activeNotePath,
  activeNotebook,
  notes,
  folders,
  expanded = false,
  onUpdateProvider,
  onSelectSession,
  onCreateSession,
  onUpdateSession,
  onDeleteSession,
  onTogglePinSkill,
  onClearPinnedSkills,
  onCreateRole,
  onEditRole,
  onToggleWeb,
  onSendMessage,
  onStopStreaming,
  onOpenNote,
  onWikilinkClick,
  onSaveToNote,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'notebook'>('all');
  const [historyQuery, setHistoryQuery] = useState('');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [notebookMenuOpen, setNotebookMenuOpen] = useState(false);
  const [skillsMenuOpen, setSkillsMenuOpen] = useState(false);
  const [savingMsgId, setSavingMsgId] = useState<string | number | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | number | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const notebookPopoverRef = useRef<HTMLDivElement>(null);
  const skillsTriggerRef = useRef<HTMLButtonElement>(null);
  const skillsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (historyOpen) return;
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 140) {
      bottomRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' });
    }
  }, [historyOpen, isStreaming, messages.length, messages[messages.length - 1]?.content]);

  useEffect(() => {
    if (!activeNotebook && historyFilter === 'notebook') {
      setHistoryFilter('all');
    }
  }, [activeNotebook, historyFilter]);

  useEffect(() => {
    if (!notebookMenuOpen && !skillsMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        notebookMenuOpen &&
        notebookPopoverRef.current &&
        !notebookPopoverRef.current.contains(e.target as Node)
      ) {
        setNotebookMenuOpen(false);
      }
      if (
        skillsMenuOpen &&
        !skillsTriggerRef.current?.contains(e.target as Node) &&
        !skillsMenuRef.current?.contains(e.target as Node)
      ) {
        setSkillsMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotebookMenuOpen(false);
        setSkillsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [notebookMenuOpen, skillsMenuOpen]);

  const handleSubmit = async () => {
    const text = input.trim();
    if (!text || isStreaming) return;
    setInput('');
    await onSendMessage(text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleCopyMessage = async (msgId: string | number, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMsgId(msgId);
      window.setTimeout(() => {
        setCopiedMsgId((prev) => (prev === msgId ? null : prev));
      }, 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleRenameSubmit = async (sessionId: string) => {
    const clean = editingTitle.trim();
    if (clean) {
      await onUpdateSession(sessionId, { title: clean });
    }
    setEditingSessionId(null);
  };

  const noteTitleByPath = useMemo(
    () => new Map(notes.map((n) => [n.path, n.title])),
    [notes]
  );
  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null;
  const currentSessionNotebook = (activeSession?.notebook ?? '').trim();
  const hasContextRules = specialization.context_files.length > 0;

  const notebookOptions = useMemo(() => {
    const all = new Set<string>([...folders, activeNotebook, currentSessionNotebook].filter(Boolean));
    return Array.from(all).sort((a, b) => a.localeCompare(b));
  }, [folders, activeNotebook, currentSessionNotebook]);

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
    <aside
      className={`w-full flex-1 min-w-0 bg-[#0d1119] flex flex-col min-h-0 ${
        expanded ? '' : 'border-l border-slate-800/90'
      }`}
    >
      {/* Top Header Bar */}
      <div className="h-11 shrink-0 px-3 border-b border-slate-800/80 bg-[#0e121b] flex items-center justify-between gap-2">
        {historyOpen ? (
          <>
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setHistoryOpen(false);
                  setEditingSessionId(null);
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition cursor-pointer shrink-0"
                title="Назад к чату"
                aria-label="Назад к чату"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-semibold text-slate-200 truncate">
                История диалогов
              </span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-800 text-slate-400 tabular-nums">
                {sessions.length}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                onCreateSession();
                setHistoryOpen(false);
              }}
              disabled={isStreaming}
              title="Новый диалог"
              aria-label="Новый диалог"
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/80 disabled:opacity-40 cursor-pointer transition shrink-0"
            >
              <MessageSquarePlus className="w-4 h-4 text-indigo-400" />
            </button>
          </>
        ) : (
          <>
            <div className="min-w-0 flex-1 flex items-center">
              <button
                type="button"
                onClick={() => {
                  setNotebookMenuOpen(false);
                  setHistoryOpen(true);
                }}
                title="История диалогов"
                aria-label="История диалогов"
                className="inline-flex items-center min-w-0 max-w-full px-2 py-1.5 -ml-1 rounded-lg text-slate-200 hover:text-white hover:bg-slate-800/70 transition cursor-pointer"
              >
                <span className="text-xs font-medium truncate">
                  {activeSession?.title || 'Новый диалог'}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {/* Notebook Binding Pill */}
              {activeSession && (
                <div className="relative" ref={notebookPopoverRef}>
                  <button
                    type="button"
                    onClick={() => setNotebookMenuOpen((v) => !v)}
                    title={
                      currentSessionNotebook
                        ? `Блокнот диалога: ${currentSessionNotebook} (нажмите для смены)`
                        : 'Общий диалог (нажмите, чтобы привязать к блокноту)'
                    }
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-800/60 hover:bg-slate-800 border border-slate-700/60 text-[11px] text-slate-300 hover:text-slate-100 transition cursor-pointer max-w-[125px]"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        currentSessionNotebook
                          ? getFolderColor(currentSessionNotebook).dotClass
                          : 'bg-slate-400'
                      }`}
                    />
                    <span className="truncate">
                      {currentSessionNotebook || 'Общий'}
                    </span>
                    <ChevronDown className="w-3 h-3 text-slate-500 shrink-0" />
                  </button>

                  {notebookMenuOpen && (
                    <div className="absolute right-0 top-full mt-1.5 w-52 rounded-xl bg-[#131824] border border-slate-700/80 shadow-2xl p-1.5 z-50 space-y-0.5">
                      <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-slate-500">
                        Привязка к блокноту
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          void onUpdateSession(activeSession.id, { notebook: '' });
                          setNotebookMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs text-left transition cursor-pointer ${
                          currentSessionNotebook === ''
                            ? 'bg-indigo-500/18 text-indigo-100'
                            : 'text-slate-300 hover:bg-slate-800/70'
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                          <span>Общий (весь Vault)</span>
                        </span>
                        {currentSessionNotebook === '' && (
                          <Check className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                        )}
                      </button>

                      {notebookOptions.map((nb) => {
                        const fStyle = getFolderColor(nb);
                        const selected = currentSessionNotebook === nb;
                        return (
                          <button
                            key={nb}
                            type="button"
                            onClick={() => {
                              void onUpdateSession(activeSession.id, { notebook: nb });
                              setNotebookMenuOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs text-left transition cursor-pointer ${
                              selected
                                ? 'bg-indigo-500/18 text-indigo-100'
                                : 'text-slate-300 hover:bg-slate-800/70'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0 truncate">
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${fStyle.dotClass}`} />
                              <span className="truncate">{nb}</span>
                            </span>
                            {selected && <Check className="w-3.5 h-3.5 text-indigo-300 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setNotebookMenuOpen(false);
                  onCreateSession();
                }}
                disabled={isStreaming}
                title="Новый диалог"
                aria-label="Новый диалог"
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/80 disabled:opacity-40 cursor-pointer transition shrink-0"
              >
                <MessageSquarePlus className="w-4 h-4 text-indigo-400" />
              </button>
            </div>
          </>
        )}
      </div>

      {historyOpen ? (
        <div className="flex-1 flex flex-col min-h-0">
          {/* History Search & Filter */}
          <div className="p-3 border-b border-slate-800/70 bg-[#0b0f17]">
            <div className={expanded ? 'max-w-3xl mx-auto w-full space-y-2' : 'w-full space-y-2'}>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                  placeholder="Поиск по диалогам..."
                  className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#090c12] border border-slate-800 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500/70 transition"
                />
                {historyQuery && (
                  <button
                    type="button"
                    onClick={() => setHistoryQuery('')}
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
                    onClick={() => setHistoryFilter('notebook')}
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
                    onClick={() => setHistoryFilter('all')}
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
                                  void handleRenameSubmit(s.id);
                                }}
                                className="flex items-center gap-1"
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingTitle}
                                  onChange={(e) => setEditingTitle(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') setEditingSessionId(null);
                                  }}
                                  className="flex-1 min-w-0 px-2 py-1 rounded bg-[#090c12] border border-indigo-500/60 text-xs text-slate-100 focus:outline-none"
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
                                  onClick={() => setEditingSessionId(null)}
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
                                  onClick={() => {
                                    onSelectSession(s.id);
                                    setHistoryOpen(false);
                                  }}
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
                                      setEditingSessionId(s.id);
                                      setEditingTitle(s.title);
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
                                    disabled={isStreaming}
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
      ) : (
        <>

      {/* Borderless Messages Timeline */}
      <div ref={messagesContainerRef} className="flex-1 overflow-y-auto px-4 py-5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-3 space-y-4">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/12 border border-indigo-400/25 flex items-center justify-center">
              <SkillIcon
                name={specialization.active_skills[0]?.icon}
                className="w-4 h-4 text-indigo-300"
              />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-100">Synapse</h3>
              <p
                className={`text-xs text-slate-400 leading-relaxed ${
                  expanded ? 'max-w-md' : 'max-w-[260px]'
                }`}
              >
                Спрашивайте по заметкам, находите связи и сохраняйте выводы обратно в Vault.
              </p>
            </div>
            <div
              className={`w-full space-y-1.5 pt-1 ${
                expanded ? 'max-w-md' : 'max-w-[280px]'
              }`}
            >
              {[
                'Найди связи между моими заметками',
                activeNotePath
                  ? 'Сделай краткую выжимку по открытой заметке'
                  : 'Какие главные темы и пробелы есть в моём Vault?',
                'Разбери слабые места и противоречия в заметках',
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void onSendMessage(prompt)}
                  className="w-full text-[11px] px-3 py-2 rounded-xl bg-slate-900/70 hover:bg-slate-800/80 border border-slate-800/80 hover:border-slate-700 text-slate-300 transition cursor-pointer text-left"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className={expanded ? 'max-w-3xl mx-auto w-full space-y-5' : 'w-full space-y-5'}>
          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-slate-800/85 text-slate-100 px-3.5 py-2 text-[13px] whitespace-pre-wrap leading-relaxed">
                    {msg.content}
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="space-y-2">
                {msg.tool_calls.length > 0 && (
                  <ToolTraceAccordion toolCalls={msg.tool_calls} />
                )}

                {msg.isError ? (
                  <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200 leading-relaxed">
                    {msg.content}
                  </div>
                ) : msg.content ? (
                  <div className="text-slate-200">
                    <MarkdownRenderer
                      content={msg.content}
                      notes={notes}
                      onWikilinkClick={onWikilinkClick}
                      compact
                    />
                  </div>
                ) : (
                  msg.isStreaming && (
                    <div className="flex items-center gap-2 text-xs text-slate-400 py-1">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                      <span>Думаю и проверяю Vault...</span>
                    </div>
                  )
                )}

                {/* Clickable Citations */}
                {msg.citations.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {msg.citations.map((path) => {
                      const fStyle = getFolderColor(path);
                      const label = noteTitleByPath.get(path) || path.split('/').pop() || path;
                      return (
                        <button
                          key={path}
                          type="button"
                          onClick={() => onOpenNote(path)}
                          title={path}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300 hover:text-slate-100 transition cursor-pointer max-w-[210px]"
                        >
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${fStyle.dotClass}`} />
                          <FileText className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate">{label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Compact Action Row */}
                {!msg.isStreaming && msg.content && !msg.isError && (
                  <div>
                    {savingMsgId !== msg.id ? (
                      <div className="flex items-center gap-3 text-[11px] text-slate-500">
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 hover:text-slate-200 transition cursor-pointer py-0.5"
                          title="Скопировать ответ"
                        >
                          {copiedMsgId === msg.id ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-300">Скопировано</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Копировать</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSavingMsgId(msg.id)}
                          className="inline-flex items-center gap-1 hover:text-indigo-300 transition cursor-pointer py-0.5"
                        >
                          <BookmarkPlus className="w-3 h-3" />
                          <span>В заметку</span>
                        </button>
                      </div>
                    ) : (
                      <SaveToNotePopover
                        messageContent={msg.content}
                        activeNotePath={activeNotePath}
                        folders={folders}
                        onSave={onSaveToNote}
                        onOpenNote={onOpenNote}
                        onClose={() => setSavingMsgId(null)}
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Unified Composer */}
      <div className="shrink-0 px-3 pb-3 pt-2 bg-[#0d1119] border-t border-slate-800/60">
        <div className={expanded ? 'max-w-3xl mx-auto w-full' : 'w-full'}>
        <div className="rounded-2xl bg-[#121722] border border-slate-800/90 focus-within:border-indigo-500/60 transition">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={2}
            placeholder="Спросить Synapse... (Enter — отправить, Shift+Enter — перенос)"
            className="w-full bg-transparent px-3.5 pt-2.5 pb-1 text-[13px] text-slate-100 placeholder-slate-500 focus:outline-none resize-none leading-relaxed"
          />

          <div className="flex items-center justify-between gap-1.5 px-2.5 pb-2 pt-1 relative">
            <div className="flex items-center gap-1 min-w-0">
              <ProviderSelector provider={provider} onUpdateProvider={onUpdateProvider} />

              {/* Web Search Toggle */}
              <button
                type="button"
                onClick={onToggleWeb}
                title={
                  enableWeb
                    ? 'Веб-поиск включён (Wikipedia / ArXiv / HN)'
                    : 'Включить веб-поиск в дополнение к Vault'
                }
                aria-label="Веб-поиск"
                className={`h-7 px-2 inline-flex items-center gap-1 rounded-lg border text-[11px] cursor-pointer transition shrink-0 ${
                  enableWeb
                    ? 'bg-cyan-500/15 border-cyan-400/45 text-cyan-200'
                    : 'bg-transparent hover:bg-slate-800/70 border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
              </button>

              {/* Skills & _context.md Popover Trigger */}
              <button
                ref={skillsTriggerRef}
                type="button"
                onClick={() => setSkillsMenuOpen((v) => !v)}
                title="Роли агента и правила блокнота"
                aria-label="Роли агента и правила блокнота"
                className={`h-7 px-2 inline-flex items-center gap-1.5 rounded-lg border text-[11px] cursor-pointer transition shrink-0 ${
                  pinnedSkills.length > 0 || skillsMenuOpen
                    ? 'bg-indigo-500/15 border-indigo-400/40 text-indigo-200'
                    : hasContextRules
                      ? 'bg-slate-800/70 hover:bg-slate-800 border-slate-700/70 text-slate-200'
                      : 'bg-transparent hover:bg-slate-800/70 border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {pinnedSkills.length > 0 ? `Роли · ${pinnedSkills.length}` : 'Авто'}
                </span>
                {hasContextRules && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                    title={`Подключены правила: ${specialization.context_files.join(', ')}`}
                  />
                )}
              </button>
            </div>

            {skillsMenuOpen && (
              <div
                ref={skillsMenuRef}
                className="absolute left-0 bottom-full mb-2 w-full sm:w-[370px] max-w-full rounded-xl bg-[#131824] border border-slate-700/80 shadow-2xl p-3 z-50 space-y-2.5"
              >
                {/* Header & Mode */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-100">
                        Роли агента
                      </span>
                      {pinnedSkills.length === 0 && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-800 text-slate-300">
                          Автоподбор
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {pinnedSkills.length > 0 && (
                        <button
                          type="button"
                          onClick={onClearPinnedSkills}
                          className="text-[11px] text-indigo-300 hover:text-indigo-200 hover:underline cursor-pointer transition"
                        >
                          Сбросить в Авто
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSkillsMenuOpen(false);
                          onCreateRole();
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-[11px] font-medium text-indigo-100 cursor-pointer transition"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Новая</span>
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-snug">
                    {pinnedSkills.length === 0
                      ? 'Агент сам выбирает стиль ответа по блокноту и вопросу. Нажмите на роль, чтобы закрепить её постоянно.'
                      : 'Закреплённые роли активны всегда; остальные могут подключаться по теме блокнота.'}
                  </p>
                </div>

                {/* Unified Roles List */}
                <div className="max-h-[340px] overflow-y-auto space-y-1.5 pr-0.5">
                  {allSkills.map((sk) => {
                    const isPinnedByUser = pinnedSkills.includes(sk.id);
                    const activeEntry = specialization.active_skills.find((a) => a.id === sk.id);
                    const isPinnedByNotebook = Boolean(activeEntry?.pinned && !isPinnedByUser);
                    const isAutoActive = Boolean(activeEntry && !isPinnedByUser && !isPinnedByNotebook);

                    return (
                      <div
                        key={sk.id}
                        className={`group w-full rounded-lg border transition flex items-start gap-1.5 p-2.5 ${
                          isPinnedByUser
                            ? 'bg-indigo-500/15 border-indigo-400/45'
                            : isPinnedByNotebook
                              ? 'bg-amber-500/10 border-amber-500/35'
                              : isAutoActive
                                ? 'bg-slate-800/75 border-cyan-500/30'
                                : 'bg-slate-900/55 border-slate-800/80 hover:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onTogglePinSkill(sk.id)}
                          className="flex-1 min-w-0 text-left flex items-start gap-2.5 cursor-pointer"
                        >
                          <SkillIcon
                            name={sk.icon}
                            className="w-3.5 h-3.5 text-cyan-300 mt-0.5 shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-slate-100 truncate">
                                {sk.name}
                              </span>
                              {isPinnedByUser ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/25 text-[10px] font-medium text-indigo-100 shrink-0">
                                  <Pin className="w-2.5 h-2.5" />
                                  Закреплена
                                </span>
                              ) : isPinnedByNotebook ? (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px] font-medium text-amber-200 shrink-0">
                                  Из _context.md
                                </span>
                              ) : isAutoActive ? (
                                <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-[10px] font-medium text-cyan-200 shrink-0">
                                  Авто
                                </span>
                              ) : (
                                <Pin className="w-3 h-3 text-slate-500 opacity-0 group-hover:opacity-100 transition shrink-0" />
                              )}
                            </div>
                            {sk.description && (
                              <p className="text-[10px] text-slate-400 line-clamp-2 leading-snug">
                                {sk.description}
                              </p>
                            )}
                            {activeEntry?.reason && !isPinnedByUser && (
                              <div
                                className={`text-[10px] truncate ${
                                  isPinnedByNotebook ? 'text-amber-300/80' : 'text-cyan-300/80'
                                }`}
                              >
                                Активна: {activeEntry.reason}
                              </div>
                            )}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setSkillsMenuOpen(false);
                            onEditRole(sk);
                          }}
                          title={`Редактировать роль «${sk.name}»`}
                          aria-label={`Редактировать роль ${sk.name}`}
                          className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-700/70 opacity-85 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer shrink-0"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Active _context.md Rules */}
                {hasContextRules && (
                  <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200">
                      <Settings className="w-3 h-3 text-amber-400 shrink-0" />
                      <span>Правила блокнота</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {specialization.context_files.map((cf) => (
                        <button
                          key={cf}
                          type="button"
                          onClick={() => {
                            onOpenNote(cf);
                            setSkillsMenuOpen(false);
                          }}
                          title={`Открыть ${cf}`}
                          className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 font-mono text-[10px] text-amber-200 cursor-pointer transition"
                        >
                          {cf}
                        </button>
                      ))}
                    </div>
                    {specialization.notebook_rules ? (
                      <pre className="text-[10px] font-mono text-slate-300 bg-[#090c12] rounded p-2 whitespace-pre-wrap max-h-28 overflow-y-auto">
                        {specialization.notebook_rules}
                      </pre>
                    ) : (
                      <p className="text-[10px] text-slate-400">
                        Правила загружены из контекста блокнота.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                title="Остановить генерацию"
                aria-label="Остановить генерацию"
                className="w-7 h-7 rounded-lg bg-rose-600/85 hover:bg-rose-500 text-white inline-flex items-center justify-center cursor-pointer transition shrink-0"
              >
                <Square className="w-3 h-3 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={!input.trim()}
                title="Отправить сообщение"
                aria-label="Отправить сообщение"
                className="w-7 h-7 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 text-white inline-flex items-center justify-center cursor-pointer transition shrink-0"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
        </div>
      </div>
        </>
      )}
    </aside>
  );
}
