import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  appendNote,
  createNotebook,
  deleteNote,
  deleteNotebook,
  getGraph,
  getRagStats,
  getVaultTree,
  importChatNote,
  readNote,
  reindexRag,
  writeNote,
} from '../api';
import type {
  CenterMode,
  GraphData,
  NoteDetail,
  NoteSummary,
  RagStats,
  TreeNode,
} from '../types';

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

export function useVaultState({
  showError,
}: {
  showError: (err: unknown, fallback?: string) => void;
}) {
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

  const activeNotePathRef = useRef<string | null>(null);
  activeNotePathRef.current = activeNote?.path ?? null;
  const noteRequestIdRef = useRef(0);
  const noteDirtyRef = useRef(false);
  const includeSemanticRef = useRef(includeSemantic);
  includeSemanticRef.current = includeSemantic;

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

  const hydrateVault = useCallback(
    (data: {
      tree: TreeNode[];
      notes: NoteSummary[];
      ragStats: RagStats;
      graphData: GraphData;
    }) => {
      setTree(data.tree);
      setNotes(data.notes);
      setRagStats(data.ragStats);
      setGraphData(data.graphData);
    },
    []
  );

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

  const refreshGraph = useCallback(
    async (semantic = includeSemanticRef.current) => {
      setGraphLoading(true);
      try {
        const g = await getGraph(semantic);
        setGraphData(g);
      } catch (err) {
        showError(err, 'Не удалось загрузить граф связей');
      } finally {
        setGraphLoading(false);
      }
    },
    [showError]
  );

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

  const handleToggleSemantic = useCallback(() => {
    setIncludeSemantic((prev) => {
      const next = !prev;
      void refreshGraph(next);
      return next;
    });
  }, [refreshGraph]);

  const handleReindex = useCallback(async () => {
    setReindexing(true);
    try {
      const res = await reindexRag(false);
      setRagStats(res);
      await Promise.all([refreshVaultTree(), refreshGraph(includeSemanticRef.current)]);
    } catch (err) {
      showError(err, 'Ошибка синхронизации');
    } finally {
      setReindexing(false);
    }
  }, [refreshGraph, refreshVaultTree, showError]);

  const handleToggleScopePath = useCallback((path: string) => {
    setScopePaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  }, []);

  const handleToggleScopeOnly = useCallback(() => {
    setScopeOnly((v) => !v);
  }, []);

  const handleClearScope = useCallback(() => {
    setScopePaths([]);
    setScopeOnly(false);
  }, []);

  const handleSaveNote = useCallback(
    async (path: string, content: string) => {
      try {
        const updated = await writeNote(path, content);
        noteDirtyRef.current = false;
        setActiveNote(updated);
        await Promise.all([
          refreshVaultTree(),
          refreshRagStats(),
          refreshGraph(includeSemanticRef.current),
        ]);
      } catch (err) {
        showError(err, `Не удалось сохранить заметку: ${path}`);
        throw err;
      }
    },
    [refreshGraph, refreshRagStats, refreshVaultTree, showError]
  );

  const handleDeleteNotes = useCallback(
    async (paths: string[]) => {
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
      setScopePaths((prev) => {
        const remaining = prev.filter((p) => !deletedSet.has(p));
        if (remaining.length === 0) setScopeOnly(false);
        return remaining;
      });

      await refreshVaultTree();
      await Promise.all([refreshRagStats(), refreshGraph(includeSemanticRef.current)]);
      if (activeNotePathRef.current && deletedSet.has(activeNotePathRef.current)) {
        closeNote(true);
      }
    },
    [closeNote, refreshGraph, refreshRagStats, refreshVaultTree, showError]
  );

  const handleCreateNotebook = useCallback(
    async (folderPath: string) => {
      await createNotebook(folderPath);
      await refreshVaultTree();
    },
    [refreshVaultTree]
  );

  const handleDeleteNotebook = useCallback(
    async (folderPath: string) => {
      try {
        await deleteNotebook(folderPath);
        const prefix = `${folderPath.replace(/\/+$/, '')}/`;
        setScopePaths((prev) => {
          const remaining = prev.filter((p) => p !== folderPath && !p.startsWith(prefix));
          if (remaining.length === 0) setScopeOnly(false);
          return remaining;
        });

        await refreshVaultTree();
        await Promise.all([refreshRagStats(), refreshGraph(includeSemanticRef.current)]);
        const current = activeNotePathRef.current;
        if (current && (current === folderPath || current.startsWith(prefix))) {
          closeNote(true);
        }
      } catch (err) {
        showError(err, `Не удалось удалить блокнот: ${folderPath}`);
      }
    },
    [closeNote, refreshGraph, refreshRagStats, refreshVaultTree, showError]
  );

  const handleCreateNote = useCallback(
    async (path: string, content: string) => {
      const created = await writeNote(path, content);
      if (!noteDirtyRef.current || confirmDiscardIfDirty()) {
        noteDirtyRef.current = false;
        setActiveNote(created);
        setCenterMode('edit');
      }
      await Promise.all([
        refreshVaultTree(),
        refreshRagStats(),
        refreshGraph(includeSemanticRef.current),
      ]);
    },
    [confirmDiscardIfDirty, refreshGraph, refreshRagStats, refreshVaultTree]
  );

  const handleImportChat = useCallback(
    async (payload: { title: string; raw_text: string; folder: string; tags: string[] }) => {
      const created = await importChatNote(payload);
      if (!noteDirtyRef.current || confirmDiscardIfDirty()) {
        noteDirtyRef.current = false;
        setActiveNote(created);
        setCenterMode('preview');
      }
      await Promise.all([
        refreshVaultTree(),
        refreshRagStats(),
        refreshGraph(includeSemanticRef.current),
      ]);
    },
    [confirmDiscardIfDirty, refreshGraph, refreshRagStats, refreshVaultTree]
  );

  const handleSaveThoughtToNote = useCallback(
    async (payload: { path: string; content: string; heading?: string | null }): Promise<string> => {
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
      await Promise.all([
        refreshVaultTree(),
        refreshRagStats(),
        refreshGraph(includeSemanticRef.current),
      ]);
      return saved.path;
    },
    [refreshGraph, refreshRagStats, refreshVaultTree]
  );

  const handleVaultUpdatedFromStream = useCallback(
    (onSpecBump: () => void) => {
      void refreshVaultTree();
      void refreshRagStats();
      void refreshGraph(includeSemanticRef.current);
      if (activeNotePathRef.current) {
        const currentPath = activeNotePathRef.current;
        void readNote(currentPath)
          .then((n) => {
            if (activeNotePathRef.current !== currentPath) return;
            if (noteDirtyRef.current) {
              showError('Агент обновил открытую заметку на диске; сохраните или закройте ваши правки.');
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
      onSpecBump();
    },
    [closeNote, refreshGraph, refreshRagStats, refreshVaultTree, showError]
  );

  const setDirty = useCallback((dirty: boolean) => {
    noteDirtyRef.current = dirty;
  }, []);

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

  const activeNotebook = activeNote?.path.includes('/') ? activeNote.path.split('/')[0] : '';
  const showCenter = Boolean(activeNote || noteLoading || centerMode === 'graph');

  return {
    ragStats,
    reindexing,
    tree,
    notes,
    activeNote,
    noteLoading,
    centerMode,
    setCenterMode,
    scopePaths,
    scopeOnly,
    searchQuery,
    setSearchQuery,
    graphData,
    graphLoading,
    includeSemantic,
    includeSemanticRef,
    folderNames,
    allTags,
    activeNotebook,
    showCenter,
    hydrateVault,
    refreshVaultTree,
    refreshRagStats,
    refreshGraph,
    openNote,
    closeNote,
    handleToggleSemantic,
    handleReindex,
    handleToggleScopePath,
    handleToggleScopeOnly,
    handleClearScope,
    handleSaveNote,
    handleDeleteNotes,
    handleCreateNotebook,
    handleDeleteNotebook,
    handleCreateNote,
    handleImportChat,
    handleSaveThoughtToNote,
    handleVaultUpdatedFromStream,
    setDirty,
  };
}
