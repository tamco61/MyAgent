import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import {
  appendNote,
  createNotebook,
  createSession,
  deleteNote,
  deleteNotebook,
  deleteSession,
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
  writeNote,
} from './api';
import { ChatPanel } from './components/ChatPanel';
import { HeaderBar } from './components/HeaderBar';
import { ImportModal } from './components/ImportModal';
import { NewNoteModal } from './components/NewNoteModal';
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
  const [mobilePane, setMobilePane] = useState<'sidebar' | 'workspace' | 'chat'>('workspace');
  const [newNoteModal, setNewNoteModal] = useState<{
    open: boolean;
    title: string;
    folder: string;
  }>({ open: false, title: '', folder: '' });

  const [toastError, setToastError] = useState<string | null>(null);

  const activeNotePathRef = useRef<string | null>(null);
  activeNotePathRef.current = activeNote?.path ?? null;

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
      setNoteLoading(true);
      try {
        const note = await readNote(path);
        setActiveNote(note);
        if (switchToPreview) {
          setCenterMode('preview');
        }
      } catch (err) {
        showError(err, `Не удалось открыть заметку: ${path}`);
      } finally {
        setNoteLoading(false);
      }
    },
    [showError]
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

        const preferred = treeRes.notes[0]?.path;
        if (preferred) {
          void openNote(preferred, true);
        }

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
  }, [openNote, showError]);

  // Keep specialization strip synced with open note, checked scope, and pinned skills
  useEffect(() => {
    let cancelled = false;
    const syncSpec = async () => {
      try {
        const spec = await previewSpecialization({
          active_note: activeNote?.path ?? null,
          scope_paths: scopePaths,
          pinned_skills: pinnedSkills,
        });
        if (!cancelled) {
          setSpecialization(spec);
        }
      } catch {
        // Non-fatal preview error
      }
    };
    void syncSpec();
    return () => {
      cancelled = true;
    };
  }, [activeNote?.path, scopePaths, pinnedSkills]);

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
    const updated = await writeNote(path, content);
    setActiveNote(updated);
    await Promise.all([refreshVaultTree(), refreshRagStats(), refreshGraph(includeSemantic)]);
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

    const treeRes = await refreshVaultTree();
    await Promise.all([refreshRagStats(), refreshGraph(includeSemantic)]);
    if (activeNote && deletedSet.has(activeNote.path)) {
      const fallback = treeRes.notes[0]?.path;
      if (fallback) {
        await openNote(fallback, true);
      } else {
        setActiveNote(null);
      }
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

      const treeRes = await refreshVaultTree();
      await Promise.all([refreshRagStats(), refreshGraph(includeSemantic)]);
      if (
        activeNote &&
        (activeNote.path === folderPath || activeNote.path.startsWith(prefix))
      ) {
        const fallback = treeRes.notes[0]?.path;
        if (fallback) {
          await openNote(fallback, true);
        } else {
          setActiveNote(null);
        }
      }
    } catch (err) {
      showError(err, `Не удалось удалить блокнот: ${folderPath}`);
    }
  };

  const handleCreateNote = async (path: string, content: string) => {
    const created = await writeNote(path, content);
    setActiveNote(created);
    setCenterMode('edit');
    await Promise.all([refreshVaultTree(), refreshRagStats(), refreshGraph(includeSemantic)]);
  };

  const handleImportChat = async (payload: {
    title: string;
    raw_text: string;
    folder: string;
    tags: string[];
  }) => {
    const created = await importChatNote(payload);
    setActiveNote(created);
    setCenterMode('preview');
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
    if (isStreaming) return;
    setActiveSessionId(sessionId);
    try {
      const hist = await getSessionMessages(sessionId);
      setMessages(normalizeStoredMessages(hist.messages));
    } catch (err) {
      showError(err, 'Не удалось загрузить историю диалога');
    }
  };

  const activeNotebook = activeNote?.path.includes('/') ? activeNote.path.split('/')[0] : '';

  const handleCreateSession = async () => {
    if (isStreaming) return;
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
    if (isStreaming) return;
    try {
      await deleteSession(sessionId);
      const remaining = sessions.filter((s) => s.id !== sessionId);
      if (remaining.length > 0) {
        setSessions(remaining);
        setActiveSessionId(remaining[0].id);
        const hist = await getSessionMessages(remaining[0].id);
        setMessages(normalizeStoredMessages(hist.messages));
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

  const handleSaveThoughtToNote = async (payload: {
    path: string;
    content: string;
    heading?: string | null;
  }): Promise<string> => {
    const saved = await appendNote({
      path: payload.path,
      content: payload.content,
      heading: payload.heading ?? null,
    });
    if (activeNote?.path === saved.path) {
      setActiveNote(saved);
    }
    await Promise.all([refreshVaultTree(), refreshRagStats(), refreshGraph(includeSemantic)]);
    return saved.path;
  };

  const handleSendMessage = async (text: string) => {
    if (isStreaming) return;

    let sessionId = activeSessionId;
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
    const assistantMsgId = `assistant-${Date.now()}`;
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
    setIsStreaming(true);

    const abortController = new AbortController();
    streamAbortRef.current = abortController;
    let vaultTouched = false;

    try {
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
            const treePromise = refreshVaultTree();
            void refreshRagStats();
            void refreshGraph(includeSemantic);
            if (activeNotePathRef.current) {
              const currentPath = activeNotePathRef.current;
              void readNote(currentPath)
                .then((n) => setActiveNote(n))
                .catch(async () => {
                  // Active note was deleted/trashed by MCP; switch to first remaining note or clear
                  setScopePaths((prev) => prev.filter((p) => p !== currentPath));
                  const res = await treePromise.catch(() => null);
                  const fallback = res?.notes[0]?.path;
                  if (fallback) {
                    await openNote(fallback, true);
                  } else {
                    setActiveNote(null);
                  }
                });
            }
            void previewSpecialization({
              active_note: activeNotePathRef.current,
              scope_paths: scopePaths,
              pinned_skills: pinnedSkills,
            })
              .then((spec) => setSpecialization(spec))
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
        await Promise.all([refreshVaultTree(), refreshRagStats(), refreshGraph(includeSemantic)]);
      } else {
        await refreshRagStats();
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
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
      } else {
        const errText = err instanceof Error ? err.message : 'Ошибка соединения со стримом';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, content: errText, isError: true, isStreaming: false }
              : m
          )
        );
      }
    } finally {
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

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0b0e14] text-slate-100">
      <HeaderBar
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

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className={`${mobilePane === 'sidebar' ? 'flex w-full' : 'hidden'} lg:flex lg:w-auto min-h-0`}>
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

        <div className={`${mobilePane === 'workspace' ? 'flex flex-1' : 'hidden'} lg:flex lg:flex-1 min-w-0 min-h-0`}>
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
            onSaveNote={handleSaveNote}
            onOfferCreateNote={handleOfferCreateNote}
            onOpenNewNote={() => setNewNoteModal({ open: true, title: '', folder: '' })}
            onTagClick={(tag) => {
              setSearchQuery(`#${tag}`);
              setMobilePane('sidebar');
            }}
          />
        </div>

        <div className={`${mobilePane === 'chat' ? 'flex w-full' : 'hidden'} lg:flex lg:w-auto min-h-0`}>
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
            onUpdateProvider={handleUpdateProvider}
            onSelectSession={(id) => void handleSelectSession(id)}
            onCreateSession={() => void handleCreateSession()}
            onUpdateSession={handleUpdateSession}
            onDeleteSession={(id) => void handleDeleteSession(id)}
            onTogglePinSkill={handleTogglePinSkill}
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
