import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { AlertCircle, X } from 'lucide-react';
import {
  getGraph,
  getProvider,
  getRagStats,
  getSessionMessages,
  getVaultTree,
  listSessions,
  listSkills,
  updateProvider,
} from './api';
import { ActivityRail } from './components/ActivityRail';
import { ChatPanel } from './components/ChatPanel';
import { ImportModal } from './components/ImportModal';
import { MobileHeader } from './components/MobileHeader';
import { NewNoteModal } from './components/NewNoteModal';
import { RoleModal } from './components/RoleModal';
import { SettingsModal } from './components/settings/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { WorkspaceCenter } from './components/WorkspaceCenter';
import { useAppearance } from './hooks/useAppearance';
import { useChatState } from './hooks/useChatState';
import { useModelLibrary } from './hooks/useModelLibrary';
import { useVaultState } from './hooks/useVaultState';
import {
  DEFAULT_CHAT_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  useWorkspaceLayout,
} from './hooks/useWorkspaceLayout';
import type {
  ProviderName,
  ProviderStatus,
  ProviderUpdatePayload,
  SettingsTab,
  SkillDef,
} from './types';

export function App() {
  const [provider, setProvider] = useState<ProviderStatus | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [settingsState, setSettingsState] = useState<{
    open: boolean;
    tab: SettingsTab;
    modelProvider: ProviderName | null;
  }>({ open: false, tab: 'appearance', modelProvider: null });
  const { appearance, updateAppearance, resetAppearance } = useAppearance();
  const { savedModels, addModel, removeModel } = useModelLibrary();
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

  const showError = useCallback((err: unknown, fallback = 'Произошла ошибка') => {
    const msg =
      typeof err === 'string'
        ? err
        : err instanceof Error
          ? err.message
          : fallback;
    setToastError(msg);
  }, []);

  const vault = useVaultState({ showError });
  const chat = useChatState({
    activeNotePath: vault.activeNote?.path ?? null,
    activeNotebook: vault.activeNotebook,
    refreshVaultTree: vault.refreshVaultTree,
    refreshRagStats: vault.refreshRagStats,
    refreshGraph: vault.refreshGraph,
    includeSemanticRef: vault.includeSemanticRef,
    onVaultUpdatedFromStream: vault.handleVaultUpdatedFromStream,
    showError,
  });

  const focusedNotePaths = useMemo(() => {
    const nb = chat.activeSessionNotebook;
    if (!nb) return [];
    const prefix = `${nb}/`;
    return vault.notes
      .filter((n) => n.path === nb || n.path.startsWith(prefix))
      .map((n) => n.path);
  }, [vault.notes, chat.activeSessionNotebook]);

  const layout = useWorkspaceLayout({ showCenter: vault.showCenter });

  // Initial App Bootstrap
  const { hydrateVault } = vault;
  const { hydrateChat } = chat;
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
        hydrateVault({
          tree: treeRes.tree,
          notes: treeRes.notes,
          ragStats: statsRes,
          graphData: graphRes,
        });

        if (sessRes.sessions.length > 0) {
          const firstId = sessRes.sessions[0].id;
          const hist = await getSessionMessages(firstId);
          if (!cancelled) {
            hydrateChat({
              skills: skillsRes.skills,
              sessions: sessRes.sessions,
              activeSessionId: firstId,
              messages: hist.messages,
            });
          }
        } else {
          hydrateChat({
            skills: skillsRes.skills,
            sessions: [],
            activeSessionId: null,
            messages: [],
          });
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
  }, [hydrateChat, hydrateVault, showError]);

  const openSettings = useCallback(
    (tab: SettingsTab = 'appearance', opts?: { provider?: ProviderName }) => {
      setSettingsState({
        open: true,
        tab,
        modelProvider: opts?.provider ?? null,
      });
    },
    []
  );

  const handleUpdateProvider = async (payload: ProviderUpdatePayload) => {
    const updated = await updateProvider(payload);
    setProvider(updated);
  };

  const handleOfferCreateNote = (target: string) => {
    const currentFolder = vault.activeNote?.path.includes('/')
      ? vault.activeNote.path.split('/')[0]
      : '';
    setNewNoteModal({
      open: true,
      title: target,
      folder: currentFolder || '',
    });
  };

  const handleChatWikilinkClick = (target: string, resolvedPath: string | null) => {
    if (resolvedPath) {
      void vault.openNote(resolvedPath, true);
    } else {
      handleOfferCreateNote(target);
    }
  };

  const handleToggleGraph = useCallback(() => {
    if (vault.centerMode === 'graph') {
      vault.setCenterMode('preview');
      if (!vault.activeNote) {
        layout.setMobilePane('chat');
      }
    } else {
      vault.setCenterMode('graph');
      layout.setMobilePane('workspace');
      void vault.refreshGraph(vault.includeSemantic);
    }
  }, [layout, vault]);

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col lg:flex-row bg-ui-canvas text-slate-100">
      <ActivityRail
        sidebarOpen={layout.sidebarOpen}
        chatOpen={layout.chatOpen}
        graphOpen={vault.centerMode === 'graph'}
        settingsOpen={settingsState.open}
        syncing={vault.reindexing}
        onToggleSidebar={layout.toggleSidebar}
        onToggleChat={layout.toggleChat}
        onToggleGraph={handleToggleGraph}
        onOpenNewNote={() => setNewNoteModal({ open: true, title: '', folder: '' })}
        onOpenImport={() => setImportOpen(true)}
        onOpenSettings={() => openSettings()}
        onSyncVault={vault.handleReindex}
      />

      <MobileHeader
        notesCount={vault.notes.length}
        showCenter={vault.showCenter}
        centerMode={vault.centerMode}
        mobilePane={layout.mobilePane}
        onSelectPane={layout.setMobilePane}
        onToggleGraph={handleToggleGraph}
        onOpenNewNote={() => setNewNoteModal({ open: true, title: '', folder: '' })}
        onOpenImport={() => setImportOpen(true)}
        onOpenSettings={() => openSettings()}
      />

      <div
        ref={layout.layoutRef}
        style={
          {
            '--sidebar-w': `${layout.sidebarWidth}px`,
            '--chat-w': `${layout.chatWidth}px`,
          } as CSSProperties
        }
        className="flex-1 flex min-w-0 min-h-0 overflow-hidden"
      >
        <div
          className={`${
            layout.mobilePane === 'sidebar' ? 'flex w-full' : 'hidden'
          } ${layout.sidebarOpen ? 'lg:flex lg:w-[var(--sidebar-w)] lg:shrink-0' : 'lg:hidden'} min-h-0`}
        >
          <Sidebar
            tree={vault.tree}
            activeNotePath={vault.activeNote?.path ?? null}
            focusedNotebook={chat.activeSessionNotebook}
            searchQuery={vault.searchQuery}
            allTags={vault.allTags}
            ragStats={vault.ragStats}
            syncing={vault.reindexing}
            onSearchQueryChange={vault.setSearchQuery}
            onSelectNote={(path) => {
              void vault.openNote(path, true);
              layout.setMobilePane('workspace');
            }}
            onSyncVault={vault.handleReindex}
            onDeleteNotes={vault.handleDeleteNotes}
            onCreateNotebook={vault.handleCreateNotebook}
            onDeleteNotebook={vault.handleDeleteNotebook}
          />
        </div>

        {/* Sidebar / Next Pane Resizer */}
        {layout.sidebarOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Изменить ширину боковой панели"
            title={`Потяните для изменения ширины (двойной клик — сброс на ${DEFAULT_SIDEBAR_WIDTH}px)`}
            onMouseDown={(e) => {
              e.preventDefault();
              layout.startDragging('sidebar', e.clientX);
            }}
            onDoubleClick={layout.resetSidebarWidth}
            className="hidden lg:flex w-1.5 -mx-[3px] relative z-20 shrink-0 cursor-col-resize items-center justify-center group select-none"
          >
            <div
              className={`w-[2px] h-full transition-colors ${
                layout.draggingPane === 'sidebar'
                  ? 'bg-indigo-400'
                  : 'bg-transparent group-hover:bg-indigo-400/70'
              }`}
            />
          </div>
        )}

        {layout.showWorkspaceCenter && (
          <>
            <div
              className={`${
                layout.mobilePane === 'workspace' ? 'flex flex-1' : 'hidden'
              } lg:flex lg:flex-1 min-w-0 min-h-0`}
            >
              <WorkspaceCenter
                mode={vault.centerMode}
                onModeChange={(m) => {
                  vault.setCenterMode(m);
                  if (m === 'graph') void vault.refreshGraph(vault.includeSemantic);
                }}
                activeNote={vault.activeNote}
                noteLoading={vault.noteLoading}
                notes={vault.notes}
                scopePaths={focusedNotePaths}
                citedPaths={chat.citedPaths}
                graphData={vault.graphData}
                graphLoading={vault.graphLoading}
                includeSemantic={vault.includeSemantic}
                onToggleSemantic={vault.handleToggleSemantic}
                onRefreshGraph={() => void vault.refreshGraph(vault.includeSemantic)}
                onOpenNote={(path, switchToPreview = true) => void vault.openNote(path, switchToPreview)}
                onCloseNote={() => vault.closeNote(false)}
                onSaveNote={vault.handleSaveNote}
                onOfferCreateNote={handleOfferCreateNote}
                onOpenNewNote={() => setNewNoteModal({ open: true, title: '', folder: '' })}
                onTagClick={(tag) => {
                  vault.setSearchQuery(/\s/.test(tag) ? `#"${tag}"` : `#${tag}`);
                  layout.setSidebarOpen(true);
                  layout.setMobilePane('sidebar');
                }}
                onDirtyChange={vault.setDirty}
                sidebarOpen={layout.sidebarOpen}
                chatOpen={layout.chatOpen}
                onOpenSidebar={() => layout.setSidebarOpen(true)}
                onOpenChat={() => layout.setChatOpen(true)}
              />
            </div>

            {/* Center / Chat Resizer */}
            {layout.chatOpen && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Изменить ширину панели чата"
                title={`Потяните для изменения ширины (двойной клик — сброс на ${DEFAULT_CHAT_WIDTH}px)`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  layout.startDragging('chat', e.clientX);
                }}
                onDoubleClick={layout.resetChatWidth}
                className="hidden lg:flex w-1.5 -mx-[3px] relative z-20 shrink-0 cursor-col-resize items-center justify-center group select-none"
              >
                <div
                  className={`w-[2px] h-full transition-colors ${
                    layout.draggingPane === 'chat'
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
            layout.showWorkspaceCenter
              ? `${
                  layout.mobilePane === 'chat' ? 'flex w-full' : 'hidden'
                } ${layout.chatOpen ? 'lg:flex lg:w-[var(--chat-w)] lg:shrink-0' : 'lg:hidden'} min-h-0`
              : `${
                  layout.mobilePane === 'sidebar' ? 'hidden' : 'flex flex-1'
                } lg:flex lg:flex-1 min-w-0 min-h-0`
          }
        >
          <ChatPanel
            sessions={chat.sessions}
            activeSessionId={chat.activeSessionId}
            activeSessionNotebook={chat.activeSessionNotebook}
            deletingSessionIds={chat.deletingSessionIds}
            messages={chat.messages}
            isStreaming={chat.isStreaming}
            provider={provider}
            savedModels={savedModels}
            specialization={chat.specialization}
            allSkills={chat.allSkills}
            pinnedSkills={chat.pinnedSkills}
            enableWeb={chat.enableWeb}
            activeNotePath={vault.activeNote?.path ?? null}
            activeNotebook={vault.activeNotebook}
            notes={vault.notes}
            folders={vault.folderNames}
            expanded={!layout.showWorkspaceCenter}
            onUpdateProvider={handleUpdateProvider}
            onSelectSession={(id) => void chat.handleSelectSession(id)}
            onCreateSession={() => void chat.handleCreateSession()}
            onUpdateSession={chat.handleUpdateSession}
            onChangeNotebook={chat.handleChangeSessionNotebook}
            onDeleteSession={(id) => void chat.handleDeleteSession(id)}
            onTogglePinSkill={chat.handleTogglePinSkill}
            onClearPinnedSkills={chat.clearPinnedSkills}
            onOpenSettings={openSettings}
            onToggleWeb={chat.toggleWeb}
            onSendMessage={chat.handleSendMessage}
            onStopStreaming={chat.handleStopStreaming}
            onOpenNote={(path) => {
              void vault.openNote(path, true);
              layout.setMobilePane('workspace');
            }}
            onWikilinkClick={(target, resolved) => {
              handleChatWikilinkClick(target, resolved);
              layout.setMobilePane('workspace');
            }}
            onSaveToNote={vault.handleSaveThoughtToNote}
          />
        </div>
      </div>

      <ImportModal
        open={importOpen}
        folders={vault.folderNames}
        onClose={() => setImportOpen(false)}
        onImport={vault.handleImportChat}
      />

      <NewNoteModal
        open={newNoteModal.open}
        initialTitle={newNoteModal.title}
        initialFolder={newNoteModal.folder}
        folders={vault.folderNames}
        onClose={() => setNewNoteModal((prev) => ({ ...prev, open: false }))}
        onCreate={vault.handleCreateNote}
      />

      <RoleModal
        open={roleModal.open}
        role={roleModal.role}
        folders={vault.folderNames}
        onClose={() => setRoleModal({ open: false, role: null })}
        onSave={chat.handleSaveRole}
        onDelete={chat.handleDeleteRole}
      />

      <SettingsModal
        open={settingsState.open}
        activeTab={settingsState.tab}
        initialModelProvider={settingsState.modelProvider}
        disableEscape={roleModal.open}
        onTabChange={(tab) => setSettingsState((prev) => ({ ...prev, tab }))}
        onClose={() => setSettingsState((prev) => ({ ...prev, open: false }))}
        appearance={appearance}
        onUpdateAppearance={updateAppearance}
        onResetAppearance={resetAppearance}
        allSkills={chat.allSkills}
        pinnedSkills={chat.pinnedSkills}
        onTogglePinSkill={chat.handleTogglePinSkill}
        onCreateRole={() => setRoleModal({ open: true, role: null })}
        onEditRole={(role) => setRoleModal({ open: true, role })}
        onDeleteRole={chat.handleDeleteRole}
        provider={provider}
        savedModels={savedModels}
        onUpdateProvider={handleUpdateProvider}
        onAddSavedModel={addModel}
        onRemoveSavedModel={removeModel}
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
