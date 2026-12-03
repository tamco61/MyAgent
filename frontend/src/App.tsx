import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AlertCircle, X } from 'lucide-react';
import {
  appendNote,
  createNotebook,
  createSession,
  createSkill,
  deleteNote,
  deleteNotebook,
  deleteSession,
  deleteSkill,
  getGraph,
  getProvider,
  getRagStats,
  getSessionMessages,
  getVaultTree,
  importChatNote,
  listSessions,
  listSkills,
  previewSpecialization,
  readNote,
  reindexRag,
  streamChatTurn,
  updateProvider,
  updateSession,
  updateSkill,
  writeNote,
} from './api';
import { ChatPanel } from './components/ChatPanel';
import { HeaderBar } from './components/HeaderBar';
import { ImportModal } from './components/ImportModal';
import { NewNoteModal } from './components/NewNoteModal';
import { RoleModal } from './components/RoleModal';
import { Sidebar } from './components/Sidebar';
import { WorkspaceCenter } from './components/WorkspaceCenter';
import type {
  CenterMode,
  ChatMessage,
  ChatSession,
  GraphData,
  NoteDetail,
  NoteSummary,
  ProviderStatus,
  ProviderUpdatePayload,
  RagStats,
  SkillDef,
  SkillUpsertPayload,
  SpecializationState,
  StoredChatMessage,
  TreeNode,
} from './types';

function normalizeStoredMessages(items: StoredChatMessage[]): ChatMessage[] {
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
    created_at: m.created_at,
  }));
}

function collectFolderNames(nodes: TreeNode[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (n.type === 'folder') {
      out.push(n.path);
      out.push(...collectFolderNames(n.children));
    }
  }
  return out;
}

const DEFAULT_SIDEBAR_WIDTH = 272;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 480;
const DEFAULT_CHAT_WIDTH = 420;
const MIN_CHAT_WIDTH = 320;
const MAX_CHAT_WIDTH = 760;
const MIN_CENTER_WIDTH = 320;
const LS_SIDEBAR_KEY = 'synapse.layout.sidebarWidth';
const LS_CHAT_KEY = 'synapse.layout.chatWidth';
const LS_SIDEBAR_OPEN_KEY = 'synapse.layout.sidebarOpen';
const LS_CHAT_OPEN_KEY = 'synapse.layout.chatOpen';

function readStoredWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  } catch {
    return fallback;
  }
}

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

export function App() {
  const [provider, setProvider] = useState<ProviderStatus | null>(null);
  const [ragStats, setRagStats] = useState<RagStats | null>(null);
  const [reindexing, setReindexing] = useState(false);

  const [tree, setTree] = useState<TreeNode[]>([]);
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [activeNote, setActiveNote] = useState<NoteDetail | null>(null);
  const [noteLoading, setNoteLoading] = useState(false);
  const [centerMode, setCenterMode] = useState<CenterMode>('preview');

  const [scopePaths, setScopePaths] = useState<string[]>([]);
  const [scopeOnly, setScopeOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [includeSemantic, setIncludeSemantic] = useState(true);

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
  const streamAbortRef = useRef<AbortController | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<'sidebar' | 'workspace' | 'chat'>('chat');
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    readStoredWidth(LS_SIDEBAR_KEY, DEFAULT_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH)
  );
  const [chatWidth, setChatWidth] = useState(() =>
    readStoredWidth(LS_CHAT_KEY, DEFAULT_CHAT_WIDTH, MIN_CHAT_WIDTH, MAX_CHAT_WIDTH)
  );
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    readStoredBool(LS_SIDEBAR_OPEN_KEY, true)
  );
  const [chatOpen, setChatOpen] = useState(() =>
    readStoredBool(LS_CHAT_OPEN_KEY, true)
  );
  const [draggingPane, setDraggingPane] = useState<'sidebar' | 'chat' | null>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{
    pane: 'sidebar' | 'chat';
    startX: number;
    startWidth: number;
  } | null>(null);
  const [newNoteModal, setNewNoteModal] = useState<{
    open: boolean;
    title: string;
    folder: string;
  }>({ open: false, title: '', folder: '' });
  const [roleModal, setRoleModal] = useState<{
    open: boolean;
    role: SkillDef | null;
  }>({ open: false, role: null });

  const [toastError, setToastError] = useState<string | null>(null);

  const activeNotePathRef = useRef<string | null>(null);
  activeNotePathRef.current = activeNote?.path ?? null;
  const noteRequestIdRef = useRef(0);
  const noteDirtyRef = useRef(false);
  const isStreamingRef = useRef(false);
  const sessionReqIdRef = useRef(0);
  const activeSessionIdRef = useRef<string | null>(null);
  activeSessionIdRef.current = activeSessionId;
  const includeSemanticRef = useRef(includeSemantic);
  includeSemanticRef.current = includeSemantic;
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const chatWidthRef = useRef(chatWidth);
  chatWidthRef.current = chatWidth;
  const [specRefreshTick, setSpecRefreshTick] = useState(0);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (noteDirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const confirmDiscardIfDirty = useCallback((nextPath?: string): boolean => {
    if (!noteDirtyRef.current) return true;
    if (nextPath && activeNotePathRef.current === nextPath) return true;
    return window.confirm('Есть несохранённые изменения. Продолжить без сохранения?');
  }, []);

  const showError = useCallback((err: unknown, fallback = 'Произошла ошибка') => {
    const msg = err instanceof Error ? err.message : fallback;
    setToastError(msg);
  }, []);

  const refreshVaultTree = useCallback(async () => {
    const res = await getVaultTree();
    setTree(res.tree);
    setNotes(res.notes);
    return res;
  }, []);

  const refreshRagStats = useCallback(async () => {
    const stats = await getRagStats();
    setRagStats(stats);
    return stats;
  }, []);

  const refreshGraph = useCallback(async (semantic = includeSemantic) => {
    setGraphLoading(true);
    try {
      const g = await getGraph(semantic);
      setGraphData(g);
    } catch (err) {
      showError(err, 'Не удалось загрузить граф связей');
    } finally {
      setGraphLoading(false);
    }
  }, [includeSemantic, showError]);

  const openNote = useCallback(
    async (path: string, switchToPreview = true) => {
      if (activeNotePathRef.current !== path && !confirmDiscardIfDirty(path)) {
        return;
      }
      const reqId = ++noteRequestIdRef.current;
      setNoteLoading(true);
      try {
        const note = await readNote(path);
        if (noteRequestIdRef.current !== reqId) return;
        noteDirtyRef.current = false;
        setActiveNote(note);
        if (switchToPreview) {
          setCenterMode('preview');
        }
      } catch (err) {
        if (noteRequestIdRef.current !== reqId) return;
        showError(err, `Не удалось открыть заметку: ${path}`);
      } finally {
        if (noteRequestIdRef.current === reqId) {
          setNoteLoading(false);
        }
      }
    },
    [confirmDiscardIfDirty, showError]
  );

  const closeNote = useCallback(
    (force = false) => {
      if (!force && !confirmDiscardIfDirty()) {
        return;
      }
      noteDirtyRef.current = false;
      noteRequestIdRef.current += 1;
      setActiveNote(null);
      setNoteLoading(false);
      setCenterMode((prev) => (prev === 'edit' ? 'preview' : prev));
    },
    [confirmDiscardIfDirty]
  );

  // Initial App Bootstrap
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      try {
        const [provRes, treeRes, statsRes, skillsRes, sessRes, graphRes] = await Promise.all([
          getProvider(),
          getVaultTree(),
          getRagStats(),
          listSkills(),
          listSessions(),
          getGraph(true),
        ]);
        if (cancelled) return;

        setProvider(provRes);
        setTree(treeRes.tree);
        setNotes(treeRes.notes);
        setRagStats(statsRes);
        setAllSkills(skillsRes.skills);
        setGraphData(graphRes);

        if (sessRes.sessions.length > 0) {
          setSessions(sessRes.sessions);
          const firstId = sessRes.sessions[0].id;
          setActiveSessionId(firstId);
          const hist = await getSessionMessages(firstId);
          if (!cancelled) {
            setMessages(normalizeStoredMessages(hist.messages));
          }
        } else {
          const created = await createSession('Новый диалог');
          if (!cancelled) {
            setSessions([created]);
            setActiveSessionId(created.id);
            setMessages([]);
          }
        }
      } catch (err) {
        if (!cancelled) {
          showError(err, 'Ошибка подключения к серверу Synapse Vault');
        }
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [showError]);

  const activeSessionNotebook = useMemo(() => {
    const activeSession = sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null;
    return (activeSession?.notebook ?? '').trim();
  }, [sessions, activeSessionId]);

  // Keep specialization strip synced with open note, active session notebook, checked scope, and pinned skills
  useEffect(() => {
    const controller = new AbortController();
    const syncSpec = async () => {
      try {
        const spec = await previewSpecialization(
          {
            active_note: activeNote?.path ?? null,
            notebook: activeSessionNotebook || null,
            scope_paths: scopePaths,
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
  }, [activeNote?.path, activeSessionNotebook, scopePaths, pinnedSkills, allSkills, specRefreshTick]);

  // Toggle semantic bridges on graph
  const handleToggleSemantic = useCallback(() => {
    setIncludeSemantic((prev) => {
      const next = !prev;
      void refreshGraph(next);
      return next;
    });
  }, [refreshGraph]);

  const handleUpdateProvider = async (payload: ProviderUpdatePayload) => {
    const updated = await updateProvider(payload);
    setProvider(updated);
  };

  const handleReindex = async () => {
    setReindexing(true);
    try {
      const res = await reindexRag(false);
      setRagStats(res);
      await Promise.all([refreshVaultTree(), refreshGraph(includeSemantic)]);
    } catch (err) {
      showError(err, 'Ошибка синхронизации');
    } finally {
      setReindexing(false);
    }
  };

  const handleToggleScopePath = (path: string) => {
    setScopePaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const handleSaveNote = async (path: string, content: string) => {
    try {
      const updated = await writeNote(path, content);
      noteDirtyRef.current = false;
      setActiveNote(updated);
      await Promise.all([refreshVaultTree(), refreshRagStats(), refreshGraph(includeSemantic)]);
    } catch (err) {
      showError(err, `Не удалось сохранить заметку: ${path}`);
      throw err;
    }
  };

  const handleDeleteNotes = async (paths: string[]) => {
    const uniquePaths = Array.from(new Set(paths.map((p) => p.trim()).filter(Boolean)));
    if (uniquePaths.length === 0) return;

    const deletedPaths: string[] = [];
    for (const p of uniquePaths) {
      try {
        await deleteNote(p);
        deletedPaths.push(p);
      } catch (err) {
        showError(err, `Не удалось удалить заметку: ${p}`);
      }
    }

    if (deletedPaths.length === 0) return;

    const deletedSet = new Set(deletedPaths);
    const remainingScope = scopePaths.filter((p) => !deletedSet.has(p));
    setScopePaths(remainingScope);
    if (remainingScope.length === 0) {
      setScopeOnly(false);
    }

    await refreshVaultTree();
    await Promise.all([refreshRagStats(), refreshGraph(includeSemantic)]);
    if (activeNote && deletedSet.has(activeNote.path)) {
      closeNote(true);
    }
  };

  const handleCreateNotebook = async (folderPath: string) => {
    await createNotebook(folderPath);
    await refreshVaultTree();
  };

  const handleDeleteNotebook = async (folderPath: string) => {
    try {
      await deleteNotebook(folderPath);
      const prefix = `${folderPath.replace(/\/+$/, '')}/`;
      const remainingScope = scopePaths.filter(
        (p) => p !== folderPath && !p.startsWith(prefix)
      );
      setScopePaths(remainingScope);
      if (remainingScope.length === 0) {
        setScopeOnly(false);
      }

      await refreshVaultTree();
      await Promise.all([refreshRagStats(), refreshGraph(includeSemantic)]);
      if (
        activeNote &&
        (activeNote.path === folderPath || activeNote.path.startsWith(prefix))
      ) {
        closeNote(true);
      }
    } catch (err) {
      showError(err, `Не удалось удалить блокнот: ${folderPath}`);
    }
  };

  const handleCreateNote = async (path: string, content: string) => {
    const created = await writeNote(path, content);
    if (!noteDirtyRef.current || confirmDiscardIfDirty()) {
      noteDirtyRef.current = false;
      setActiveNote(created);
      setCenterMode('edit');
    }
    await Promise.all([refreshVaultTree(), refreshRagStats(), refreshGraph(includeSemantic)]);
  };

  const handleImportChat = async (payload: {
    title: string;
    raw_text: string;
    folder: string;
    tags: string[];
  }) => {
    const created = await importChatNote(payload);
    if (!noteDirtyRef.current || confirmDiscardIfDirty()) {
      noteDirtyRef.current = false;
      setActiveNote(created);
      setCenterMode('preview');
    }
    await Promise.all([refreshVaultTree(), refreshRagStats(), refreshGraph(includeSemantic)]);
  };

  const handleOfferCreateNote = (target: string) => {
    const currentFolder = activeNote?.path.includes('/')
      ? activeNote.path.split('/')[0]
      : '';
    setNewNoteModal({
      open: true,
      title: target,
      folder: currentFolder || '',
    });
  };

  const handleChatWikilinkClick = (target: string, resolvedPath: string | null) => {
    if (resolvedPath) {
      void openNote(resolvedPath, true);
    } else {
      handleOfferCreateNote(target);
    }
  };

  // Sessions
  const handleSelectSession = async (sessionId: string) => {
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
  };

  const activeNotebook = activeNote?.path.includes('/') ? activeNote.path.split('/')[0] : '';

  const handleCreateSession = async () => {
    if (isStreamingRef.current) return;
    try {
      const created = await createSession(
        'Новый диалог',
        activeNote ? [activeNote.path] : [],
        activeNotebook
      );
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setMessages([]);
    } catch (err) {
      showError(err, 'Не удалось создать диалог');
    }
  };

  const handleUpdateSession = async (
    sessionId: string,
    payload: { title?: string; notebook?: string }
  ) => {
    try {
      const updated = await updateSession(sessionId, payload);
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? updated : s)));
    } catch (err) {
      showError(err, 'Не удалось обновить диалог');
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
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
          activeNote ? [activeNote.path] : [],
          activeNotebook
        );
        setSessions([created]);
        setActiveSessionId(created.id);
        setMessages([]);
      }
    } catch (err) {
      showError(err, 'Не удалось удалить диалог');
    }
  };

  const handleTogglePinSkill = (skillId: string) => {
    setPinnedSkills((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId]
    );
  };

  const handleSaveRole = async (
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
  };

  const handleDeleteRole = async (roleId: string) => {
    await deleteSkill(roleId);
    setPinnedSkills((prev) => prev.filter((id) => id !== roleId));
    const skillsRes = await listSkills();
    setAllSkills(skillsRes.skills);
  };

  const handleSaveThoughtToNote = async (payload: {
    path: string;
    content: string;
    heading?: string | null;
  }): Promise<string> => {
    if (
      activeNotePathRef.current === payload.path &&
      noteDirtyRef.current &&
      !window.confirm('Есть несохранённые изменения в открытой заметке. Перезаписать её?')
    ) {
      throw new Error('Сохранение отменено: в открытой заметке есть несохранённые правки.');
    }
    const saved = await appendNote({
      path: payload.path,
      content: payload.content,
      heading: payload.heading ?? null,
    });
    if (activeNotePathRef.current === saved.path) {
      noteDirtyRef.current = false;
      setActiveNote(saved);
    }
    await Promise.all([refreshVaultTree(), refreshRagStats(), refreshGraph(includeSemantic)]);
    return saved.path;
  };

  const handleSendMessage = async (text: string) => {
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
          activeNote ? [activeNote.path] : [],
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
          active_note: activeNote?.path ?? null,
          scope_paths: scopePaths,
          scope_only: scopeOnly && scopePaths.length > 0,
          pinned_skills: pinnedSkills,
          enable_web: enableWeb,
        },
        (ev) => {
          if (ev.type === 'specialization') {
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
                m.id === assistantMsgId ? { ...m, content: m.content + ev.delta } : m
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
            void refreshVaultTree();
            void refreshRagStats();
            void refreshGraph(includeSemanticRef.current);
            if (activeNotePathRef.current) {
              const currentPath = activeNotePathRef.current;
              void readNote(currentPath)
                .then((n) => {
                  if (activeNotePathRef.current !== currentPath) return;
                  if (noteDirtyRef.current) {
                    setToastError('Агент обновил открытую заметку на диске; сохраните или закройте ваши правки.');
                    return;
                  }
                  setActiveNote(n);
                })
                .catch((err: unknown) => {
                  if (activeNotePathRef.current !== currentPath) return;
                  const msg = err instanceof Error ? err.message.toLowerCase() : '';
                  if (msg.includes('404') || msg.includes('not found')) {
                    setScopePaths((prev) => {
                      const next = prev.filter((p) => p !== currentPath);
                      if (next.length === 0) setScopeOnly(false);
                      return next;
                    });
                    closeNote(true);
                  }
                });
            }
            setSpecRefreshTick((n) => n + 1);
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
                      isStreaming: false,
                    }
                  : m
              )
            );
          }
        },
        abortController.signal
      );

      // Refresh session list (for auto-generated title) and stats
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
          prev.map((m) => (m.id === assistantMsgId && m.isStreaming ? { ...m, isStreaming: false } : m))
        );
      }
      isStreamingRef.current = false;
      setIsStreaming(false);
      streamAbortRef.current = null;
    }
  };

  const handleStopStreaming = () => {
    streamAbortRef.current?.abort();
  };

  const folderNames = useMemo(() => collectFolderNames(tree), [tree]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of notes) {
      for (const t of n.tags) {
        const clean = t.trim();
        if (clean) counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }, [notes]);

  // Cited paths across active session messages (for GraphView glow highlight)
  const citedPaths = useMemo(() => {
    const out: string[] = [];
    for (const msg of messages) {
      for (const c of msg.citations) {
        if (c && !out.includes(c)) out.push(c);
      }
    }
    return out;
  }, [messages]);

  const showCenter = Boolean(activeNote || noteLoading || centerMode === 'graph');
  const showWorkspaceCenter = showCenter || !chatOpen;

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_SIDEBAR_KEY, String(sidebarWidth));
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_CHAT_KEY, String(chatWidth));
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [chatWidth]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_SIDEBAR_OPEN_KEY, String(sidebarOpen));
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [sidebarOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_CHAT_OPEN_KEY, String(chatOpen));
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, [chatOpen]);

  useEffect(() => {
    if (!showCenter && mobilePane === 'workspace') {
      setMobilePane('chat');
    }
  }, [showCenter, mobilePane]);

  useEffect(() => {
    if (!draggingPane) return;

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMouseMove = (ev: MouseEvent) => {
      const drag = dragStartRef.current;
      const total = layoutRef.current?.clientWidth ?? window.innerWidth;
      if (!drag) return;

      if (drag.pane === 'sidebar') {
        const rightReserve = showWorkspaceCenter
          ? MIN_CENTER_WIDTH + (chatOpen ? chatWidthRef.current : 0)
          : MIN_CHAT_WIDTH;
        const maxAllowed = Math.min(MAX_SIDEBAR_WIDTH, total - rightReserve);
        const clampedMax = Math.max(MIN_SIDEBAR_WIDTH, maxAllowed);
        const next = Math.min(
          clampedMax,
          Math.max(MIN_SIDEBAR_WIDTH, drag.startWidth + (ev.clientX - drag.startX))
        );
        setSidebarWidth(next);
      } else {
        const usedLeft = sidebarOpen ? sidebarWidthRef.current : 0;
        const maxAllowed = Math.min(
          MAX_CHAT_WIDTH,
          total - usedLeft - MIN_CENTER_WIDTH
        );
        const clampedMax = Math.max(MIN_CHAT_WIDTH, maxAllowed);
        const next = Math.min(
          clampedMax,
          Math.max(MIN_CHAT_WIDTH, drag.startWidth + (drag.startX - ev.clientX))
        );
        setChatWidth(next);
      }
    };

    const onMouseUp = () => {
      dragStartRef.current = null;
      setDraggingPane(null);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [draggingPane, sidebarOpen, chatOpen, showWorkspaceCenter]);

  useEffect(() => {
    if (draggingPane) return;
    const clampWidthsToViewport = () => {
      if (window.innerWidth < 1024) return;
      const total = layoutRef.current?.clientWidth ?? window.innerWidth;

      if (sidebarOpen) {
        const rightReserve = showWorkspaceCenter
          ? MIN_CENTER_WIDTH + (chatOpen ? chatWidth : 0)
          : MIN_CHAT_WIDTH;
        const maxSide = Math.max(
          MIN_SIDEBAR_WIDTH,
          Math.min(MAX_SIDEBAR_WIDTH, total - rightReserve)
        );
        if (sidebarWidth > maxSide) {
          setSidebarWidth(maxSide);
        }
        const effectiveSide = Math.min(sidebarWidth, maxSide);
        if (showWorkspaceCenter && chatOpen) {
          const maxChat = Math.max(
            MIN_CHAT_WIDTH,
            Math.min(MAX_CHAT_WIDTH, total - effectiveSide - MIN_CENTER_WIDTH)
          );
          if (chatWidth > maxChat) {
            setChatWidth(maxChat);
          }
        }
      } else if (showWorkspaceCenter && chatOpen) {
        const maxChat = Math.max(
          MIN_CHAT_WIDTH,
          Math.min(MAX_CHAT_WIDTH, total - MIN_CENTER_WIDTH)
        );
        if (chatWidth > maxChat) {
          setChatWidth(maxChat);
        }
      }
    };

    clampWidthsToViewport();
    window.addEventListener('resize', clampWidthsToViewport);
    return () => window.removeEventListener('resize', clampWidthsToViewport);
  }, [draggingPane, sidebarOpen, chatOpen, showWorkspaceCenter, sidebarWidth, chatWidth]);

  const handleToggleGraph = useCallback(() => {
    if (centerMode === 'graph') {
      setCenterMode('preview');
      if (!activeNote) {
        setMobilePane('chat');
      }
    } else {
      setCenterMode('graph');
      setMobilePane('workspace');
      void refreshGraph(includeSemantic);
    }
  }, [centerMode, activeNote, includeSemantic, refreshGraph]);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0b0e14] text-slate-100">
      <HeaderBar
        sidebarOpen={sidebarOpen}
        chatOpen={chatOpen}
        graphOpen={centerMode === 'graph'}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onToggleChat={() => setChatOpen((v) => !v)}
        onToggleGraph={handleToggleGraph}
        onOpenNewNote={() => setNewNoteModal({ open: true, title: '', folder: '' })}
        onOpenImport={() => setImportOpen(true)}
      />

      {/* Responsive Pane Switcher on Narrow Screens (<1024px) */}
      <div className="flex lg:hidden shrink-0 border-b border-slate-800/90 bg-[#0e131c] px-3 py-1.5 gap-1.5 text-xs">
        <button
          type="button"
          onClick={() => setMobilePane('sidebar')}
          className={`flex-1 py-1 rounded-md font-medium transition cursor-pointer ${
            mobilePane === 'sidebar'
              ? 'bg-slate-800 text-slate-100'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Vault ({notes.length})
        </button>
        {showCenter && (
          <button
            type="button"
            onClick={() => setMobilePane('workspace')}
            className={`flex-1 py-1 rounded-md font-medium transition cursor-pointer ${
              mobilePane === 'workspace'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {centerMode === 'graph' ? 'Граф' : 'Заметка'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setMobilePane('chat')}
          className={`flex-1 py-1 rounded-md font-medium transition cursor-pointer ${
            mobilePane === 'chat'
              ? 'bg-indigo-600/80 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Чат
        </button>
      </div>

      <div
        ref={layoutRef}
        style={
          {
            '--sidebar-w': `${sidebarWidth}px`,
            '--chat-w': `${chatWidth}px`,
          } as CSSProperties
        }
        className="flex-1 flex min-h-0 overflow-hidden"
      >
        <div
          className={`${
            mobilePane === 'sidebar' ? 'flex w-full' : 'hidden'
          } ${sidebarOpen ? 'lg:flex lg:w-[var(--sidebar-w)] lg:shrink-0' : 'lg:hidden'} min-h-0`}
        >
          <Sidebar
            tree={tree}
            activeNotePath={activeNote?.path ?? null}
            scopePaths={scopePaths}
            scopeOnly={scopeOnly}
            searchQuery={searchQuery}
            allTags={allTags}
            ragStats={ragStats}
            syncing={reindexing}
            onSearchQueryChange={setSearchQuery}
            onSelectNote={(path) => {
              void openNote(path, true);
              setMobilePane('workspace');
            }}
            onToggleScopePath={handleToggleScopePath}
            onToggleScopeOnly={() => setScopeOnly((v) => !v)}
            onClearScope={() => {
              setScopePaths([]);
              setScopeOnly(false);
            }}
            onSyncVault={handleReindex}
            onDeleteNotes={handleDeleteNotes}
            onCreateNotebook={handleCreateNotebook}
            onDeleteNotebook={handleDeleteNotebook}
          />
        </div>

        {/* Sidebar / Next Pane Resizer */}
        {sidebarOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Изменить ширину боковой панели"
            title="Потяните для изменения ширины (двойной клик — сброс)"
            onMouseDown={(e) => {
              e.preventDefault();
              dragStartRef.current = {
                pane: 'sidebar',
                startX: e.clientX,
                startWidth: sidebarWidth,
              };
              setDraggingPane('sidebar');
            }}
            onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
            className="hidden lg:flex w-1.5 -mx-[3px] relative z-20 shrink-0 cursor-col-resize items-center justify-center group select-none"
          >
            <div
              className={`w-[2px] h-full transition-colors ${
                draggingPane === 'sidebar'
                  ? 'bg-indigo-400'
                  : 'bg-transparent group-hover:bg-indigo-400/70'
              }`}
            />
          </div>
        )}

        {showWorkspaceCenter && (
          <>
            <div
              className={`${
                mobilePane === 'workspace' ? 'flex flex-1' : 'hidden'
              } lg:flex lg:flex-1 min-w-0 min-h-0`}
            >
              <WorkspaceCenter
                mode={centerMode}
                onModeChange={(m) => {
                  setCenterMode(m);
                  if (m === 'graph') void refreshGraph(includeSemantic);
                }}
                activeNote={activeNote}
                noteLoading={noteLoading}
                notes={notes}
                scopePaths={scopePaths}
                citedPaths={citedPaths}
                graphData={graphData}
                graphLoading={graphLoading}
                includeSemantic={includeSemantic}
                onToggleSemantic={handleToggleSemantic}
                onRefreshGraph={() => void refreshGraph(includeSemantic)}
                onOpenNote={(path, switchToPreview = true) => void openNote(path, switchToPreview)}
                onCloseNote={() => closeNote(false)}
                onSaveNote={handleSaveNote}
                onOfferCreateNote={handleOfferCreateNote}
                onOpenNewNote={() => setNewNoteModal({ open: true, title: '', folder: '' })}
                onTagClick={(tag) => {
                  setSearchQuery(/\s/.test(tag) ? `#"${tag}"` : `#${tag}`);
                  setSidebarOpen(true);
                  setMobilePane('sidebar');
                }}
                onDirtyChange={(dirty) => {
                  noteDirtyRef.current = dirty;
                }}
                sidebarOpen={sidebarOpen}
                chatOpen={chatOpen}
                onOpenSidebar={() => setSidebarOpen(true)}
                onOpenChat={() => setChatOpen(true)}
              />
            </div>

            {/* Center / Chat Resizer */}
            {chatOpen && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Изменить ширину панели чата"
                title="Потяните для изменения ширины (двойной клик — сброс)"
                onMouseDown={(e) => {
                  e.preventDefault();
                  dragStartRef.current = {
                    pane: 'chat',
                    startX: e.clientX,
                    startWidth: chatWidth,
                  };
                  setDraggingPane('chat');
                }}
                onDoubleClick={() => setChatWidth(DEFAULT_CHAT_WIDTH)}
                className="hidden lg:flex w-1.5 -mx-[3px] relative z-20 shrink-0 cursor-col-resize items-center justify-center group select-none"
              >
                <div
                  className={`w-[2px] h-full transition-colors ${
                    draggingPane === 'chat'
                      ? 'bg-indigo-400'
                      : 'bg-transparent group-hover:bg-indigo-400/70'
                  }`}
                />
              </div>
            )}
          </>
        )}

        <div
          className={
            showWorkspaceCenter
              ? `${
                  mobilePane === 'chat' ? 'flex w-full' : 'hidden'
                } ${chatOpen ? 'lg:flex lg:w-[var(--chat-w)] lg:shrink-0' : 'lg:hidden'} min-h-0`
              : `${
                  mobilePane === 'sidebar' ? 'hidden' : 'flex flex-1'
                } lg:flex lg:flex-1 min-w-0 min-h-0`
          }
        >
          <ChatPanel
            sessions={sessions}
            activeSessionId={activeSessionId}
            messages={messages}
            isStreaming={isStreaming}
            provider={provider}
            specialization={specialization}
            allSkills={allSkills}
            pinnedSkills={pinnedSkills}
            enableWeb={enableWeb}
            activeNotePath={activeNote?.path ?? null}
            activeNotebook={activeNotebook}
            notes={notes}
            folders={folderNames}
            expanded={!showWorkspaceCenter}
            onUpdateProvider={handleUpdateProvider}
            onSelectSession={(id) => void handleSelectSession(id)}
            onCreateSession={() => void handleCreateSession()}
            onUpdateSession={handleUpdateSession}
            onDeleteSession={(id) => void handleDeleteSession(id)}
            onTogglePinSkill={handleTogglePinSkill}
            onClearPinnedSkills={() => setPinnedSkills([])}
            onCreateRole={() => setRoleModal({ open: true, role: null })}
            onEditRole={(role) => setRoleModal({ open: true, role })}
            onToggleWeb={() => setEnableWeb((v) => !v)}
            onSendMessage={handleSendMessage}
            onStopStreaming={handleStopStreaming}
            onOpenNote={(path) => {
              void openNote(path, true);
              setMobilePane('workspace');
            }}
            onWikilinkClick={(target, resolved) => {
              handleChatWikilinkClick(target, resolved);
              setMobilePane('workspace');
            }}
            onSaveToNote={handleSaveThoughtToNote}
          />
        </div>
      </div>

      <ImportModal
        open={importOpen}
        folders={folderNames}
        onClose={() => setImportOpen(false)}
        onImport={handleImportChat}
      />

      <NewNoteModal
        open={newNoteModal.open}
        initialTitle={newNoteModal.title}
        initialFolder={newNoteModal.folder}
        folders={folderNames}
        onClose={() => setNewNoteModal((prev) => ({ ...prev, open: false }))}
        onCreate={handleCreateNote}
      />

      <RoleModal
        open={roleModal.open}
        role={roleModal.role}
        folders={folderNames}
        onClose={() => setRoleModal({ open: false, role: null })}
        onSave={handleSaveRole}
        onDelete={handleDeleteRole}
      />

      {toastError && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-950/95 border border-rose-500/50 text-xs text-rose-100 shadow-2xl backdrop-blur max-w-md">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span className="truncate">{toastError}</span>
          <button
            type="button"
            onClick={() => setToastError(null)}
            className="text-rose-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
