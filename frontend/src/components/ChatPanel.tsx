import { useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Globe,
  Layers,
  Loader2,
  MessageSquarePlus,
  Pin,
  Send,
  Settings,
  SlidersHorizontal,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ActiveSkill,
  ChatMessage,
  ChatSession,
  NoteSummary,
  SkillDef,
  SpecializationState,
} from '../types';
import { getFolderColor, suggestPathFromTitle } from '../utils/wikilinks';
import { SkillIcon } from '../utils/skillIcons';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ChatPanelProps {
  sessions: ChatSession[];
  activeSessionId: string | null;
  messages: ChatMessage[];
  isStreaming: boolean;
  specialization: SpecializationState;
  allSkills: SkillDef[];
  pinnedSkills: string[];
  enableWeb: boolean;
  activeNotePath: string | null;
  scopePaths: string[];
  scopeOnly: boolean;
  notes: NoteSummary[];
  folders: string[];
  onSelectSession: (sessionId: string) => void;
  onCreateSession: () => void;
  onDeleteSession: (sessionId: string) => void;
  onTogglePinSkill: (skillId: string) => void;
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

function ToolTraceAccordion({ toolCalls }: { toolCalls: ChatMessage['tool_calls'] }) {
  const hasRunning = toolCalls.some((t) => t.status === 'running');
  const [open, setOpen] = useState(hasRunning);

  useEffect(() => {
    if (hasRunning) setOpen(true);
  }, [hasRunning]);

  const runningTool = toolCalls.find((t) => t.status === 'running');

  return (
    <div className="mb-2.5 rounded-xl bg-[#0a0e15] border border-slate-800/90 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-300 hover:bg-slate-800/40 transition cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {hasRunning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />
          ) : (
            <Wrench className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          )}
          <span className="font-medium truncate">
            Ход работы (MCP / Tools) · {toolCalls.length}
          </span>
          {runningTool && (
            <span className="text-[10px] font-mono text-cyan-300 truncate">
              {runningTool.name}...
            </span>
          )}
        </div>
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-800/80 divide-y divide-slate-800/60 max-h-64 overflow-y-auto">
          {toolCalls.map((tc, idx) => (
            <div key={`${tc.call_id}-${idx}`} className="px-3 py-2 text-[11px] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-indigo-300 truncate">
                  {tc.name}
                </span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full border shrink-0 ${
                    tc.status === 'running'
                      ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                      : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {tc.status === 'running' ? 'выполняется' : 'готово'}
                </span>
              </div>
              {tc.arguments && (
                <div className="font-mono text-[10px] text-slate-400 bg-slate-900/80 rounded px-2 py-1 overflow-x-auto whitespace-pre-wrap break-all">
                  {tc.arguments}
                </div>
              )}
              {tc.output_preview && (
                <div className="font-mono text-[10px] text-slate-400/90 bg-[#070a0f] border border-slate-800/70 rounded px-2 py-1 max-h-24 overflow-y-auto whitespace-pre-wrap break-words">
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
  specialization,
  allSkills,
  pinnedSkills,
  enableWeb,
  activeNotePath,
  scopePaths,
  scopeOnly,
  notes,
  folders,
  onSelectSession,
  onCreateSession,
  onDeleteSession,
  onTogglePinSkill,
  onToggleWeb,
  onSendMessage,
  onStopStreaming,
  onOpenNote,
  onWikilinkClick,
  onSaveToNote,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const [skillsMenuOpen, setSkillsMenuOpen] = useState(false);
  const [hoveredSkill, setHoveredSkill] = useState<ActiveSkill | null>(null);
  const [savingMsgId, setSavingMsgId] = useState<string | number | null>(null);
  const [showCtxPopup, setShowCtxPopup] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const skillsPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, messages[messages.length - 1]?.content]);

  useEffect(() => {
    if (!skillsMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (skillsPopoverRef.current && !skillsPopoverRef.current.contains(e.target as Node)) {
        setSkillsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [skillsMenuOpen]);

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

  const noteTitleByPath = new Map(notes.map((n) => [n.path, n.title]));

  const scopeSummaryLabel =
    scopePaths.length > 0
      ? scopeOnly
        ? `Только выбранные: ${scopePaths.length}`
        : `Фокус: ${scopePaths.length} зам.`
      : 'Весь Vault (RAG)';

  return (
    <aside className="w-full lg:w-[370px] xl:w-[430px] shrink-0 border-l border-slate-800/90 bg-[#0d1119] flex flex-col min-h-0 flex-1 lg:flex-none">
      {/* Top Session Bar */}
      <div className="h-11 shrink-0 px-3 border-b border-slate-800/90 bg-[#0f141f] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <select
            value={activeSessionId ?? ''}
            onChange={(e) => {
              if (e.target.value) onSelectSession(e.target.value);
            }}
            className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-[#090c12] border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-indigo-500 truncate cursor-pointer"
            title="Выбрать диалог"
          >
            {sessions.length === 0 && <option value="">Новый диалог</option>}
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>

          {activeSessionId && sessions.length > 0 && (
            <button
              type="button"
              onClick={() => onDeleteSession(activeSessionId)}
              disabled={isStreaming}
              title="Удалить текущий диалог"
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-slate-800/80 disabled:opacity-40 cursor-pointer transition shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onCreateSession}
          disabled={isStreaming}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 disabled:opacity-40 cursor-pointer transition shrink-0"
        >
          <MessageSquarePlus className="w-3.5 h-3.5 text-indigo-400" />
          <span>Новый диалог</span>
        </button>
      </div>

      {/* Dynamic Specialization Strip */}
      <div className="shrink-0 px-3 py-2 border-b border-slate-800/90 bg-[#0b0f17] space-y-1.5 relative">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
            {specialization.active_skills.map((sk) => (
              <div
                key={sk.id}
                onMouseEnter={() => setHoveredSkill(sk)}
                onMouseLeave={() => setHoveredSkill(null)}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] transition cursor-default ${
                  sk.pinned
                    ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-100'
                    : 'bg-slate-800/90 border-slate-700/80 text-slate-200'
                }`}
                title={`${sk.description}\nОснование: ${sk.reason}`}
              >
                <SkillIcon name={sk.icon} className="w-3 h-3 text-cyan-300 shrink-0" />
                <span className="truncate max-w-[165px] font-medium">{sk.name}</span>
                {sk.pinned && <Pin className="w-2.5 h-2.5 text-indigo-300 shrink-0" />}
              </div>
            ))}

            {specialization.context_files.length > 0 && (
              <button
                type="button"
                onClick={() => setShowCtxPopup((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-[10px] text-amber-200 hover:bg-amber-500/25 cursor-pointer transition"
                title="Активные правила блокнота (_context.md)"
              >
                <Settings className="w-2.5 h-2.5 text-amber-400" />
                <span>_context.md</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {/* Pin Skills Popover Trigger */}
            <div className="relative" ref={skillsPopoverRef}>
              <button
                type="button"
                onClick={() => setSkillsMenuOpen((v) => !v)}
                title="Закрепить или выбрать навыки агента"
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition ${
                  pinnedSkills.length > 0 || skillsMenuOpen
                    ? 'bg-indigo-500/20 border-indigo-400/45 text-indigo-200'
                    : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span className="hidden sm:inline">Навыки</span>
                {pinnedSkills.length > 0 && (
                  <span className="text-[10px] px-1 rounded bg-indigo-500/30 text-indigo-100">
                    {pinnedSkills.length}
                  </span>
                )}
              </button>

              {skillsMenuOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-72 rounded-xl bg-[#131824] border border-slate-700/80 shadow-2xl p-2.5 z-40 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-200 px-1 flex items-center justify-between">
                    <span>Навыки (skills/*.md)</span>
                    <span className="text-[10px] font-normal text-slate-400">
                      Закрепление
                    </span>
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-1">
                    {allSkills.map((sk) => {
                      const isPinned = pinnedSkills.includes(sk.id);
                      const isActive = specialization.active_skills.some((a) => a.id === sk.id);
                      return (
                        <button
                          key={sk.id}
                          type="button"
                          onClick={() => onTogglePinSkill(sk.id)}
                          className={`w-full text-left p-2 rounded-lg border transition cursor-pointer flex items-start gap-2 ${
                            isPinned
                              ? 'bg-indigo-500/18 border-indigo-400/45'
                              : isActive
                                ? 'bg-slate-800/70 border-slate-700/80'
                                : 'bg-slate-900/60 border-slate-800/80 hover:border-slate-700'
                          }`}
                        >
                          <SkillIcon
                            name={sk.icon}
                            className="w-3.5 h-3.5 text-cyan-300 mt-0.5 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-medium text-slate-100 truncate">
                                {sk.name}
                              </span>
                              <Pin
                                className={`w-3 h-3 shrink-0 ${
                                  isPinned ? 'text-indigo-300' : 'text-slate-600'
                                }`}
                              />
                            </div>
                            <p className="text-[10px] text-slate-400 line-clamp-2 mt-0.5 leading-snug">
                              {sk.description}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Web Search Toggle */}
            <button
              type="button"
              onClick={onToggleWeb}
              title={
                enableWeb
                  ? 'Веб-поиск включён (DuckDuckGo + fetch_webpage)'
                  : 'Включить веб-поиск в дополнение к Vault'
              }
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition ${
                enableWeb
                  ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="w-3 h-3" />
              <span>Веб-поиск</span>
            </button>
          </div>
        </div>

        {/* Hover Skill Info Strip */}
        {hoveredSkill && (
          <div className="text-[11px] rounded-lg bg-[#131824] border border-slate-700/80 px-2.5 py-1.5 text-slate-300 shadow-lg">
            <div className="flex items-center justify-between gap-2 mb-0.5">
              <span className="font-semibold text-slate-100">{hoveredSkill.name}</span>
              <span className="text-[10px] text-cyan-300">{hoveredSkill.reason}</span>
            </div>
            <p className="text-[10px] text-slate-400 leading-snug">
              {hoveredSkill.description}
            </p>
          </div>
        )}

        {/* Active _context.md Rules Popup */}
        {showCtxPopup && specialization.context_files.length > 0 && (
          <div className="text-[11px] rounded-lg bg-[#131824] border border-amber-500/35 p-2.5 space-y-1.5 shadow-lg">
            <div className="flex items-center justify-between text-amber-200 font-medium">
              <span>Правила _context.md ({specialization.context_files.join(', ')})</span>
              <button
                type="button"
                onClick={() => setShowCtxPopup(false)}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {specialization.notebook_rules ? (
              <pre className="text-[10px] font-mono text-slate-300 bg-[#090c12] rounded p-2 whitespace-pre-wrap max-h-32 overflow-y-auto">
                {specialization.notebook_rules}
              </pre>
            ) : (
              <p className="text-[10px] text-slate-400">Правила загружены из контекста блокнота.</p>
            )}
          </div>
        )}
      </div>

      {/* Messages Timeline */}
      <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center">
              <SkillIcon
                name={specialization.active_skills[0]?.icon}
                className="w-5 h-5 text-indigo-300"
              />
            </div>
            <div className="space-y-1">
              <h3 className="text-xs font-semibold text-slate-200">
                Synapse готов к исследованию
              </h3>
              <p className="text-[11px] text-slate-400 leading-relaxed max-w-xs">
                Задайте вопрос по открытой заметке, свяжите идеи между блокнотами или попросите
                сохранить структурированный конспект в Vault.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              {[
                'Найди связи между заметками по текущей теме',
                'Какие главные узкие места описаны в блокнотах?',
                'Сделай критический разбор (red-team) моих заметок',
              ].map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void onSendMessage(prompt)}
                  className="text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 transition cursor-pointer text-left"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[88%] rounded-2xl rounded-br-sm bg-indigo-600/25 border border-indigo-400/30 px-3.5 py-2.5 text-xs text-slate-100 whitespace-pre-wrap leading-relaxed">
                    {msg.content}
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="space-y-1.5">
                <div
                  className={`rounded-2xl rounded-bl-sm border p-3.5 ${
                    msg.isError
                      ? 'bg-rose-500/10 border-rose-500/30'
                      : 'bg-[#111622] border-slate-800/90'
                  }`}
                >
                  {msg.tool_calls.length > 0 && (
                    <ToolTraceAccordion toolCalls={msg.tool_calls} />
                  )}

                  {msg.content ? (
                    <MarkdownRenderer
                      content={msg.content}
                      notes={notes}
                      onWikilinkClick={onWikilinkClick}
                      compact
                    />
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
                    <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 mr-0.5">
                        Источники:
                      </span>
                      {msg.citations.map((path) => {
                        const fStyle = getFolderColor(path);
                        const label = noteTitleByPath.get(path) || path.split('/').pop() || path;
                        return (
                          <button
                            key={path}
                            type="button"
                            onClick={() => onOpenNote(path)}
                            title={path}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-[11px] text-slate-200 transition cursor-pointer max-w-[210px]"
                          >
                            <FileText
                              className="w-3 h-3 shrink-0"
                              style={{ color: fStyle.hex }}
                            />
                            <span className="truncate">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Save to Note Action */}
                {!msg.isStreaming && msg.content && !msg.isError && (
                  <div className="px-1">
                    {savingMsgId !== msg.id ? (
                      <button
                        type="button"
                        onClick={() => setSavingMsgId(msg.id)}
                        className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-indigo-300 transition cursor-pointer py-0.5"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>Сохранить в заметку</span>
                      </button>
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
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <div className="shrink-0 p-3 border-t border-slate-800/90 bg-[#0b0f17] space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border ${
              scopePaths.length > 0
                ? 'bg-indigo-500/15 border-indigo-400/40 text-indigo-200'
                : 'bg-slate-900 border-slate-800 text-slate-400'
            }`}
          >
            <Layers className="w-3 h-3" />
            <span>{scopeSummaryLabel}</span>
          </span>

          {activeNotePath && (
            <span className="text-[10px] font-mono text-slate-500 truncate max-w-[200px]">
              Открыта: {activeNotePath.split('/').pop()}
            </span>
          )}
        </div>

        <div className="relative rounded-xl bg-[#090c12] border border-slate-800 focus-within:border-indigo-500/70 transition">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={3}
            placeholder="Спросить Synapse... (Enter — отправить, Shift+Enter — перенос)"
            className="w-full bg-transparent px-3 pt-2.5 pb-9 text-xs text-slate-100 placeholder-slate-500 focus:outline-none resize-none leading-relaxed"
          />
          <div className="absolute right-2 bottom-2 flex items-center gap-1.5">
            {isStreaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white text-[11px] font-medium cursor-pointer transition"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Стоп</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={!input.trim()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-[11px] font-medium cursor-pointer transition"
              >
                <Send className="w-3 h-3" />
                <span>Отправить</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
