import { useEffect, useRef, useState } from 'react';
import {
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
  Pin,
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
  notes: NoteSummary[];
  folders: string[];
  onUpdateProvider: (payload: ProviderUpdatePayload) => Promise<void>;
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
  notes,
  folders,
  onUpdateProvider,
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
  const [sessionsMenuOpen, setSessionsMenuOpen] = useState(false);
  const [skillsMenuOpen, setSkillsMenuOpen] = useState(false);
  const [savingMsgId, setSavingMsgId] = useState<string | number | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | number | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const sessionsPopoverRef = useRef<HTMLDivElement>(null);
  const skillsTriggerRef = useRef<HTMLButtonElement>(null);
  const skillsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, messages[messages.length - 1]?.content]);

  useEffect(() => {
    if (!sessionsMenuOpen && !skillsMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        sessionsMenuOpen &&
        sessionsPopoverRef.current &&
        !sessionsPopoverRef.current.contains(e.target as Node)
      ) {
        setSessionsMenuOpen(false);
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
        setSessionsMenuOpen(false);
        setSkillsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [sessionsMenuOpen, skillsMenuOpen]);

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

  const noteTitleByPath = new Map(notes.map((n) => [n.path, n.title]));
  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null;
  const activeSkillsCount = specialization.active_skills.length;
  const hasContextRules = specialization.context_files.length > 0;

  return (
    <aside className="w-full lg:w-[370px] xl:w-[430px] shrink-0 border-l border-slate-800/90 bg-[#0d1119] flex flex-col min-h-0 flex-1 lg:flex-none">
      {/* Single Clean Top Session Bar */}
      <div className="h-11 shrink-0 px-3 border-b border-slate-800/80 bg-[#0e121b] flex items-center justify-between gap-2">
        <div className="relative flex-1 min-w-0" ref={sessionsPopoverRef}>
          <button
            type="button"
            onClick={() => setSessionsMenuOpen((v) => !v)}
            title="Переключить диалог"
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-slate-800/60 text-left transition cursor-pointer"
          >
            <span className="text-xs font-medium text-slate-200 truncate">
              {activeSession?.title || 'Новый диалог'}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                sessionsMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {sessionsMenuOpen && (
            <div className="absolute left-0 top-full mt-1.5 w-full min-w-[260px] rounded-xl bg-[#131824] border border-slate-700/80 shadow-2xl p-1.5 z-50">
              <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-slate-500 flex items-center justify-between">
                <span>Диалоги ({sessions.length})</span>
              </div>
              {sessions.length === 0 ? (
                <div className="px-2.5 py-3 text-xs text-slate-500 text-center">
                  История пуста
                </div>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-0.5">
                  {sessions.map((s) => {
                    const isCurrent = s.id === activeSessionId;
                    return (
                      <div
                        key={s.id}
                        className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs transition ${
                          isCurrent
                            ? 'bg-indigo-500/18 text-indigo-100'
                            : 'text-slate-300 hover:bg-slate-800/70'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSession(s.id);
                            setSessionsMenuOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left truncate cursor-pointer"
                        >
                          {s.title}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSession(s.id);
                          }}
                          disabled={isStreaming}
                          title="Удалить диалог"
                          className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded text-slate-500 hover:text-rose-300 disabled:opacity-30 transition cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setSessionsMenuOpen(false);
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

      {/* Borderless Messages Timeline */}
      <div className="flex-1 overflow-y-auto px-4 py-5 space-y-5">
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
              <p className="text-xs text-slate-400 leading-relaxed max-w-[260px]">
                Спрашивайте по заметкам, находите связи и сохраняйте выводы обратно в Vault.
              </p>
            </div>
            <div className="w-full max-w-[280px] space-y-1.5 pt-1">
              {[
                'Найди связи между моими заметками',
                'Сделай краткую выжимку по открытой заметке',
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
          messages.map((msg) => {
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
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Unified Composer */}
      <div className="shrink-0 px-3 pb-3 pt-2 bg-[#0d1119] border-t border-slate-800/60">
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
                title="Навыки агента (skills/*.md) и правила блокнота (_context.md)"
                aria-label="Навыки и контекст"
                className={`h-7 px-2 inline-flex items-center gap-1 rounded-lg border text-[11px] cursor-pointer transition shrink-0 ${
                  pinnedSkills.length > 0 || skillsMenuOpen || hasContextRules
                    ? 'bg-indigo-500/15 border-indigo-400/40 text-indigo-200'
                    : 'bg-transparent hover:bg-slate-800/70 border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {(pinnedSkills.length > 0 || activeSkillsCount > 0) && (
                  <span className="text-[10px] font-medium tabular-nums">
                    {pinnedSkills.length > 0 ? pinnedSkills.length : activeSkillsCount}
                  </span>
                )}
                {hasContextRules && (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                )}
              </button>
            </div>

            {skillsMenuOpen && (
              <div
                ref={skillsMenuRef}
                className="absolute left-0 right-0 bottom-full mb-2 rounded-xl bg-[#131824] border border-slate-700/80 shadow-2xl p-3 z-50 space-y-3"
              >
                    {/* Active Skills Summary */}
                    {specialization.active_skills.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-500">
                          Активны сейчас
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {specialization.active_skills.map((sk) => (
                            <span
                              key={sk.id}
                              title={`${sk.description}\nОснование: ${sk.reason}`}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] ${
                                sk.pinned
                                  ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-100'
                                  : 'bg-slate-800/90 border-slate-700/80 text-slate-200'
                              }`}
                            >
                              <SkillIcon name={sk.icon} className="w-3 h-3 text-cyan-300 shrink-0" />
                              <span>{sk.name}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* All Skills List (Pin / Unpin) */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-200 flex items-center justify-between">
                        <span>Навыки (skills/*.md)</span>
                        <span className="text-[10px] font-normal text-slate-400">
                          Закрепление
                        </span>
                      </div>
                      <div className="max-h-52 overflow-y-auto space-y-1">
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

                    {/* Active _context.md Rules */}
                    {hasContextRules && (
                      <div className="pt-2 border-t border-slate-800/80 space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200">
                          <Settings className="w-3 h-3 text-amber-400 shrink-0" />
                          <span className="truncate">
                            Правила ({specialization.context_files.join(', ')})
                          </span>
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
    </aside>
  );
}
