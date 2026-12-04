import { useEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Check, Copy, FileText, Loader2 } from 'lucide-react';
import type { ChatMessage, NoteSummary, SpecializationState } from '../../types';
import { SkillIcon } from '../../utils/skillIcons';
import { getFolderColor } from '../../utils/wikilinks';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { SaveToNotePopover } from './SaveToNotePopover';
import { ToolTraceAccordion } from './ToolTraceAccordion';

interface ChatMessageListProps {
  messages: ChatMessage[];
  isStreaming: boolean;
  historyOpen: boolean;
  expanded: boolean;
  specialization: SpecializationState;
  activeNotePath: string | null;
  notes: NoteSummary[];
  folders: string[];
  onSendMessage: (text: string) => Promise<void>;
  onOpenNote: (path: string) => void;
  onWikilinkClick: (target: string, resolvedPath: string | null) => void;
  onSaveToNote: (payload: {
    path: string;
    content: string;
    heading?: string | null;
    author_model?: string | null;
  }) => Promise<string>;
}

function formatTokenCount(n: number): string {
  if (n >= 1000) {
    return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  }
  return String(n);
}

function formatUsageTooltip(usage: NonNullable<ChatMessage['usage']>): string {
  const parts = [
    `Всего: ${usage.total_tokens.toLocaleString('ru-RU')} ток.`,
    `вход: ${usage.input_tokens.toLocaleString('ru-RU')}`,
    `выход: ${usage.output_tokens.toLocaleString('ru-RU')}`,
  ];
  if (usage.cached_tokens) {
    parts.push(`кэш: ${usage.cached_tokens.toLocaleString('ru-RU')}`);
  }
  if (usage.requests) {
    parts.push(`шагов LLM: ${usage.requests}`);
  }
  if (usage.cleared_tool_outputs) {
    parts.push(`сжато tool-ответов: ${usage.cleared_tool_outputs}`);
  }
  if (usage.compacted_messages) {
    parts.push(`сжато реплик: ${usage.compacted_messages}`);
  }
  return parts.join(' · ');
}

export function ChatMessageList({
  messages,
  isStreaming,
  historyOpen,
  expanded,
  specialization,
  activeNotePath,
  notes,
  folders,
  onSendMessage,
  onOpenNote,
  onWikilinkClick,
  onSaveToNote,
}: ChatMessageListProps) {
  const [savingMsgId, setSavingMsgId] = useState<string | number | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | number | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (historyOpen) return;
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 140) {
      bottomRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' });
    }
  }, [historyOpen, isStreaming, messages.length, messages[messages.length - 1]?.content]);

  const noteTitleByPath = useMemo(
    () => new Map(notes.map((n) => [n.path, n.title])),
    [notes]
  );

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

  return (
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
        <div className={expanded ? 'max-w-[var(--ui-reading-max-w)] mx-auto w-full space-y-5' : 'w-full space-y-5'}>
          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-slate-800/85 text-slate-100 px-3.5 py-2 text-[length:var(--ui-chat-size)] whitespace-pre-wrap leading-relaxed">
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
                      <span>
                        {msg.compacting
                          ? 'Сжимаю раннюю историю диалога...'
                          : 'Думаю и проверяю Vault...'}
                      </span>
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
                        {msg.usage && msg.usage.total_tokens > 0 && (
                          <span
                            title={formatUsageTooltip(msg.usage)}
                            className="ml-auto font-mono text-[10px] px-1.5 py-0.5 rounded bg-ui-input border border-slate-800/80 text-slate-400 tabular-nums"
                          >
                            {formatTokenCount(msg.usage.total_tokens)} tok
                            {msg.usage.cleared_tool_outputs
                              ? ` · −${msg.usage.cleared_tool_outputs} tool`
                              : ''}
                            {msg.usage.compacted_messages ? ' · сводка' : ''}
                          </span>
                        )}
                      </div>
                    ) : (
                      <SaveToNotePopover
                        messageContent={msg.content}
                        messageModel={msg.model}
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
  );
}
