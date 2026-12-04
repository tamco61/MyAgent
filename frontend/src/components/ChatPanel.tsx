import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  Globe,
  MessageSquarePlus,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import type {
  ChatMessage,
  ChatSession,
  NoteSummary,
  ProviderName,
  ProviderStatus,
  ProviderUpdatePayload,
  SettingsTab,
  SkillDef,
  SpecializationState,
} from '../types';
import type { ModelLibrary } from '../hooks/useModelLibrary';
import { getFolderColor } from '../utils/wikilinks';
import { ProviderSelector } from './ProviderSelector';
import { ChatHistoryView } from './chat/ChatHistoryView';
import { ChatMessageList } from './chat/ChatMessageList';
import { RolesPopover } from './chat/RolesPopover';

interface ChatPanelProps {
  sessions: ChatSession[];
  activeSessionId: string | null;
  messages: ChatMessage[];
  isStreaming: boolean;
  provider: ProviderStatus | null;
  savedModels: ModelLibrary;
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
  onOpenSettings: (tab: SettingsTab, opts?: { provider?: ProviderName }) => void;
  onToggleWeb: () => void;
  onSendMessage: (text: string) => Promise<void>;
  onStopStreaming: () => void;
  onOpenNote: (path: string) => void;
  onWikilinkClick: (target: string, resolvedPath: string | null) => void;
  onSaveToNote: (payload: {
    path: string;
    content: string;
    heading?: string | null;
    author_model?: string | null;
  }) => Promise<string>;
}

export function ChatPanel({
  sessions,
  activeSessionId,
  messages,
  isStreaming,
  provider,
  savedModels,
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
  onOpenSettings,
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

  const notebookPopoverRef = useRef<HTMLDivElement>(null);
  const skillsTriggerRef = useRef<HTMLButtonElement>(null);
  const skillsMenuRef = useRef<HTMLDivElement>(null);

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

  const handleRenameSubmit = async (sessionId: string) => {
    const clean = editingTitle.trim();
    if (clean) {
      await onUpdateSession(sessionId, { title: clean });
    }
    setEditingSessionId(null);
  };

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null;
  const currentSessionNotebook = (activeSession?.notebook ?? '').trim();
  const hasContextRules = specialization.context_files.length > 0;

  const notebookOptions = useMemo(() => {
    const all = new Set<string>([...folders, activeNotebook, currentSessionNotebook].filter(Boolean));
    return Array.from(all).sort((a, b) => a.localeCompare(b));
  }, [folders, activeNotebook, currentSessionNotebook]);

  return (
    <aside
      className={`w-full flex-1 min-w-0 bg-ui-panel flex flex-col min-h-0 ${
        expanded ? '' : 'border-l border-slate-800/90'
      }`}
    >
      {/* Top Header Bar */}
      <div className="h-11 shrink-0 px-3 border-b border-slate-800/80 bg-ui-header flex items-center justify-between gap-2">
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
                        ? `Фокус диалога: только блокнот «${currentSessionNotebook}» (нажмите для смены)`
                        : 'Общий диалог по всему Vault (нажмите, чтобы сфокусировать на блокноте)'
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
                    <div className="absolute right-0 top-full mt-1.5 w-52 rounded-xl bg-ui-elevated border border-slate-700/80 shadow-2xl p-1.5 z-50 space-y-0.5">
                      <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-slate-500">
                        Фокус диалога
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
        <ChatHistoryView
          sessions={sessions}
          activeSessionId={activeSessionId}
          activeNotebook={activeNotebook}
          expanded={expanded}
          isStreaming={isStreaming}
          historyQuery={historyQuery}
          historyFilter={historyFilter}
          editingSessionId={editingSessionId}
          editingTitle={editingTitle}
          onHistoryQueryChange={setHistoryQuery}
          onHistoryFilterChange={setHistoryFilter}
          onStartRename={(id, title) => {
            setEditingSessionId(id);
            setEditingTitle(title);
          }}
          onEditingTitleChange={setEditingTitle}
          onCancelRename={() => setEditingSessionId(null)}
          onSubmitRename={handleRenameSubmit}
          onSelectSession={(id) => {
            onSelectSession(id);
            setHistoryOpen(false);
          }}
          onDeleteSession={onDeleteSession}
        />
      ) : (
        <>
          <ChatMessageList
            messages={messages}
            isStreaming={isStreaming}
            historyOpen={historyOpen}
            expanded={expanded}
            specialization={specialization}
            activeNotePath={activeNotePath}
            notes={notes}
            folders={folders}
            onSendMessage={onSendMessage}
            onOpenNote={onOpenNote}
            onWikilinkClick={onWikilinkClick}
            onSaveToNote={onSaveToNote}
          />

          {/* Unified Composer */}
          <div className="shrink-0 px-3 pb-3 pt-2 bg-ui-panel border-t border-slate-800/60">
            <div className={expanded ? 'max-w-[var(--ui-reading-max-w)] mx-auto w-full' : 'w-full'}>
              <div className="rounded-2xl bg-ui-elevated border border-slate-800/90 focus-within:border-indigo-500/60 transition">
                <textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  rows={2}
                  placeholder="Спросить Synapse... (Enter — отправить, Shift+Enter — перенос)"
                  className="w-full bg-transparent px-3.5 pt-2.5 pb-1 text-[length:var(--ui-chat-size)] text-slate-100 placeholder-slate-500 focus:outline-none resize-none leading-relaxed"
                />

                <div className="flex items-center justify-between gap-1.5 px-2.5 pb-2 pt-1 relative">
                  <div className="flex items-center gap-1 min-w-0">
                    <ProviderSelector
                      provider={provider}
                      savedModels={savedModels}
                      onUpdateProvider={onUpdateProvider}
                      onOpenModelSettings={(provId) =>
                        onOpenSettings('models', provId ? { provider: provId } : undefined)
                      }
                    />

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
                    <RolesPopover
                      ref={skillsMenuRef}
                      allSkills={allSkills}
                      pinnedSkills={pinnedSkills}
                      specialization={specialization}
                      hasContextRules={hasContextRules}
                      onTogglePinSkill={onTogglePinSkill}
                      onClearPinnedSkills={onClearPinnedSkills}
                      onOpenAgentSettings={() => onOpenSettings('agents')}
                      onOpenNote={onOpenNote}
                      onCloseMenu={() => setSkillsMenuOpen(false)}
                    />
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
