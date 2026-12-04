import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  createSession,
  createSkill,
  deleteSession,
  deleteSkill,
  getSessionMessages,
  listSessions,
  listSkills,
  previewSpecialization,
  streamChatTurn,
  updateSession,
  updateSkill,
} from '../api';
import type {
  ChatMessage,
  ChatSession,
  SkillDef,
  SkillUpsertPayload,
  SpecializationState,
  StoredChatMessage,
} from '../types';

export function normalizeStoredMessages(items: StoredChatMessage[]): ChatMessage[] {
  return items.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    tool_calls: m.meta?.tool_calls ?? [],
    citations: m.meta?.citations ?? [],
    active_skills: m.meta?.active_skills ?? [],
    isError: Boolean(m.meta?.error),
    provider: m.meta?.provider,
    model: m.meta?.model,
    usage: m.meta?.usage,
    created_at: m.created_at,
  }));
}

interface UseChatStateOptions {
  activeNotePath: string | null;
  activeNotebook: string;
  refreshVaultTree: () => Promise<unknown>;
  refreshRagStats: () => Promise<unknown>;
  refreshGraph: (semantic?: boolean) => Promise<void>;
  includeSemanticRef: RefObject<boolean>;
  onVaultUpdatedFromStream: (onSpecBump: () => void) => void;
  showError: (err: unknown, fallback?: string) => void;
}

export function useChatState({
  activeNotePath,
  activeNotebook,
  refreshVaultTree,
  refreshRagStats,
  refreshGraph,
  includeSemanticRef,
  onVaultUpdatedFromStream,
  showError,
}: UseChatStateOptions) {
  const [allSkills, setAllSkills] = useState<SkillDef[]>([]);
  const [pinnedSkills, setPinnedSkills] = useState<string[]>([]);
  const [specialization, setSpecialization] = useState<SpecializationState>({
    active_skills: [],
    notebook_rules: '',
    context_files: [],
  });
  const [enableWeb, setEnableWeb] = useState(false);

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [specRefreshTick, setSpecRefreshTick] = useState(0);

  const streamAbortRef = useRef<AbortController | null>(null);
  const isStreamingRef = useRef(false);
  const sessionReqIdRef = useRef(0);
  const activeSessionIdRef = useRef<string | null>(null);
  activeSessionIdRef.current = activeSessionId;

  const hydrateChat = useCallback(
    (data: {
      skills: SkillDef[];
      sessions: ChatSession[];
      activeSessionId: string | null;
      messages: StoredChatMessage[];
    }) => {
      setAllSkills(data.skills);
      setSessions(data.sessions);
      setActiveSessionId(data.activeSessionId);
      setMessages(normalizeStoredMessages(data.messages));
    },
    []
  );

  const bumpSpecRefresh = useCallback(() => {
    setSpecRefreshTick((n) => n + 1);
  }, []);

  const activeSessionNotebook = useMemo(() => {
    const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null;
    return (activeSession?.notebook ?? '').trim();
  }, [sessions, activeSessionId]);

  useEffect(() => {
    const controller = new AbortController();
    const syncSpec = async () => {
      try {
        const spec = await previewSpecialization(
          {
            active_note: activeNotePath,
            notebook: activeSessionNotebook || null,
            scope_paths: activeSessionNotebook ? [activeSessionNotebook] : [],
            pinned_skills: pinnedSkills,
          },
          controller.signal
        );
        if (!controller.signal.aborted) {
          setSpecialization(spec);
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          // Non-fatal preview error
        }
      }
    };
    void syncSpec();
    return () => {
      controller.abort();
    };
  }, [activeNotePath, activeSessionNotebook, pinnedSkills, allSkills, specRefreshTick]);

  const handleSelectSession = useCallback(
    async (sessionId: string) => {
      if (isStreamingRef.current) return;
      const reqId = ++sessionReqIdRef.current;
      setActiveSessionId(sessionId);
      try {
        const hist = await getSessionMessages(sessionId);
        if (sessionReqIdRef.current !== reqId) return;
        setMessages(normalizeStoredMessages(hist.messages));
      } catch (err) {
        if (sessionReqIdRef.current !== reqId) return;
        showError(err, 'Не удалось загрузить историю диалога');
      }
    },
    [showError]
  );

  const handleCreateSession = useCallback(async () => {
    if (isStreamingRef.current) return;
    try {
      const created = await createSession(
        'Новый диалог',
        activeNotePath ? [activeNotePath] : [],
        activeNotebook
      );
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setMessages([]);
    } catch (err) {
      showError(err, 'Не удалось создать диалог');
    }
  }, [activeNotePath, activeNotebook, showError]);

  const handleUpdateSession = useCallback(
    async (sessionId: string, payload: { title?: string; notebook?: string }) => {
      try {
        const updated = await updateSession(sessionId, payload);
        setSessions((prev) => prev.map((s) => (s.id === sessionId ? updated : s)));
      } catch (err) {
        showError(err, 'Не удалось обновить диалог');
      }
    },
    [showError]
  );

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      if (isStreamingRef.current) return;
      try {
        await deleteSession(sessionId);
        let remainingSnapshot: ChatSession[] = [];
        setSessions((prev) => {
          remainingSnapshot = prev.filter((s) => s.id !== sessionId);
          return remainingSnapshot;
        });

        if (sessionId !== activeSessionIdRef.current) {
          return;
        }

        if (remainingSnapshot.length > 0) {
          const nextId = remainingSnapshot[0].id;
          const reqId = ++sessionReqIdRef.current;
          setActiveSessionId(nextId);
          const hist = await getSessionMessages(nextId);
          if (sessionReqIdRef.current === reqId) {
            setMessages(normalizeStoredMessages(hist.messages));
          }
        } else {
          const created = await createSession(
            'Новый диалог',
            activeNotePath ? [activeNotePath] : [],
            activeNotebook
          );
          setSessions([created]);
          setActiveSessionId(created.id);
          setMessages([]);
        }
      } catch (err) {
        showError(err, 'Не удалось удалить диалог');
      }
    },
    [activeNotePath, activeNotebook, showError]
  );

  const handleTogglePinSkill = useCallback((skillId: string) => {
    setPinnedSkills((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId]
    );
  }, []);

  const clearPinnedSkills = useCallback(() => {
    setPinnedSkills([]);
  }, []);

  const handleSaveRole = useCallback(
    async (
      payload: SkillUpsertPayload,
      opts: { roleId?: string; pinAfterCreate?: boolean }
    ) => {
      let saved: SkillDef;
      if (opts.roleId) {
        saved = await updateSkill(opts.roleId, payload);
      } else {
        saved = await createSkill(payload);
      }
      const skillsRes = await listSkills();
      setAllSkills(skillsRes.skills);
      if (!opts.roleId && opts.pinAfterCreate) {
        setPinnedSkills((prev) => (prev.includes(saved.id) ? prev : [...prev, saved.id]));
      }
    },
    []
  );

  const handleDeleteRole = useCallback(async (roleId: string) => {
    await deleteSkill(roleId);
    setPinnedSkills((prev) => prev.filter((id) => id !== roleId));
    const skillsRes = await listSkills();
    setAllSkills(skillsRes.skills);
  }, []);

  const toggleWeb = useCallback(() => {
    setEnableWeb((v) => !v);
  }, []);

  const handleSendMessage = useCallback(
    async (text: string) => {
      if (isStreamingRef.current) return;
      isStreamingRef.current = true;
      setIsStreaming(true);

      const assistantMsgId = `assistant-${Date.now()}`;
      let streamRegistered = false;

      try {
        let sessionId = activeSessionIdRef.current;
        if (!sessionId) {
          const created = await createSession(
            'Новый диалог',
            activeNotePath ? [activeNotePath] : [],
            activeNotebook
          );
          sessionId = created.id;
          setSessions((prev) => [created, ...prev]);
          setActiveSessionId(sessionId);
        }

        const userMsg: ChatMessage = {
          id: `user-${Date.now()}`,
          role: 'user',
          content: text,
          tool_calls: [],
          citations: [],
          active_skills: [],
        };
        const assistantMsg: ChatMessage = {
          id: assistantMsgId,
          role: 'assistant',
          content: '',
          tool_calls: [],
          citations: [],
          active_skills: specialization.active_skills,
          isStreaming: true,
        };

        setMessages((prev) => [...prev, userMsg, assistantMsg]);
        streamRegistered = true;

        const abortController = new AbortController();
        streamAbortRef.current = abortController;
        let vaultTouched = false;

        await streamChatTurn(
          {
            session_id: sessionId,
            message: text,
            active_note: activeNotePath,
            scope_paths: activeSessionNotebook ? [activeSessionNotebook] : [],
            scope_only: Boolean(activeSessionNotebook),
            pinned_skills: pinnedSkills,
            enable_web: enableWeb,
          },
          (ev) => {
            if (ev.type === 'compaction') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, compacting: ev.status === 'running' } : m
                )
              );
            } else if (ev.type === 'specialization') {
              setSpecialization({
                active_skills: ev.active_skills,
                notebook_rules: ev.notebook_rules,
                context_files: ev.context_files,
              });
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, active_skills: ev.active_skills } : m
                )
              );
            } else if (ev.type === 'token') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, compacting: false, content: m.content + ev.delta }
                    : m
                )
              );
            } else if (ev.type === 'tool_call') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        tool_calls: [
                          ...m.tool_calls,
                          {
                            call_id: ev.call_id,
                            name: ev.name,
                            arguments: ev.arguments,
                            output_preview: ev.output_preview,
                            status: 'running',
                          },
                        ],
                      }
                    : m
                )
              );
            } else if (ev.type === 'tool_output') {
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantMsgId) return m;
                  let matched = false;
                  let updatedCalls = m.tool_calls.map((tc) => {
                    if (ev.call_id && tc.call_id === ev.call_id) {
                      matched = true;
                      return { ...tc, output_preview: ev.output_preview, status: 'done' as const };
                    }
                    return tc;
                  });
                  if (!matched) {
                    let fallbackDone = false;
                    updatedCalls = m.tool_calls.map((tc) => {
                      if (!fallbackDone && tc.status === 'running' && tc.name === ev.name) {
                        fallbackDone = true;
                        return { ...tc, output_preview: ev.output_preview, status: 'done' as const };
                      }
                      return tc;
                    });
                  }
                  const mergedCitations = [...m.citations];
                  for (const c of ev.citations) {
                    if (c && !mergedCitations.includes(c)) {
                      mergedCitations.push(c);
                    }
                  }
                  return { ...m, tool_calls: updatedCalls, citations: mergedCitations };
                })
              );
            } else if (ev.type === 'vault_updated') {
              vaultTouched = true;
              onVaultUpdatedFromStream(bumpSpecRefresh);
            } else if (ev.type === 'skills_updated') {
              void listSkills()
                .then((res) => {
                  setAllSkills(res.skills);
                  const validIds = new Set(res.skills.map((s) => s.id));
                  setPinnedSkills((prev) => prev.filter((id) => validIds.has(id)));
                })
                .catch(() => {});
            } else if (ev.type === 'done') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        id: ev.message_id,
                        content: ev.full_text,
                        tool_calls: ev.tool_calls,
                        citations: ev.citations,
                        active_skills: ev.active_skills,
                        provider: ev.provider ?? m.provider,
                        model: ev.model ?? m.model,
                        usage: ev.usage ?? m.usage,
                        compacting: false,
                        isStreaming: false,
                      }
                    : m
                )
              );
            } else if (ev.type === 'error') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        id: ev.message_id ?? m.id,
                        content: ev.message,
                        isError: true,
                        compacting: false,
                        isStreaming: false,
                      }
                    : m
                )
              );
            }
          },
          abortController.signal
        );

        const sessList = await listSessions();
        setSessions(sessList.sessions);
        if (vaultTouched) {
          await Promise.all([
            refreshVaultTree(),
            refreshRagStats(),
            refreshGraph(includeSemanticRef.current),
          ]);
        } else {
          await refreshRagStats();
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          if (streamRegistered) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: m.content || '*(Генерация остановлена пользователем)*',
                      isStreaming: false,
                    }
                  : m
              )
            );
          }
        } else {
          const errText = err instanceof Error ? err.message : 'Ошибка соединения со стримом';
          if (streamRegistered) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: errText, isError: true, isStreaming: false }
                  : m
              )
            );
          } else {
            showError(err, errText);
          }
        }
      } finally {
        if (streamRegistered) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId && m.isStreaming ? { ...m, isStreaming: false } : m
            )
          );
        }
        isStreamingRef.current = false;
        setIsStreaming(false);
        streamAbortRef.current = null;
      }
    },
    [
      activeNotePath,
      activeNotebook,
      activeSessionNotebook,
      bumpSpecRefresh,
      enableWeb,
      includeSemanticRef,
      onVaultUpdatedFromStream,
      pinnedSkills,
      refreshGraph,
      refreshRagStats,
      refreshVaultTree,
      showError,
      specialization.active_skills,
    ]
  );

  const handleStopStreaming = useCallback(() => {
    streamAbortRef.current?.abort();
  }, []);

  const citedPaths = useMemo(() => {
    const out: string[] = [];
    for (const msg of messages) {
      for (const c of msg.citations) {
        if (c && !out.includes(c)) out.push(c);
      }
    }
    return out;
  }, [messages]);

  return {
    allSkills,
    pinnedSkills,
    specialization,
    enableWeb,
    sessions,
    activeSessionId,
    activeSessionNotebook,
    messages,
    isStreaming,
    citedPaths,
    hydrateChat,
    handleSelectSession,
    handleCreateSession,
    handleUpdateSession,
    handleDeleteSession,
    handleTogglePinSkill,
    clearPinnedSkills,
    handleSaveRole,
    handleDeleteRole,
    toggleWeb,
    handleSendMessage,
    handleStopStreaming,
  };
}
