import type { ReactNode } from 'react';
import {
  BrainCircuit,
  FilePlus2,
  Import,
  MessageSquare,
  Network,
  PanelLeft,
  RefreshCw,
  Settings,
} from 'lucide-react';

interface ActivityRailProps {
  sidebarOpen: boolean;
  chatOpen: boolean;
  graphOpen: boolean;
  settingsOpen?: boolean;
  syncing: boolean;
  onToggleSidebar: () => void;
  onToggleChat: () => void;
  onToggleGraph: () => void;
  onOpenNewNote: () => void;
  onOpenImport: () => void;
  onOpenSettings: () => void;
  onSyncVault: () => Promise<void>;
}

interface RailButtonProps {
  label: string;
  active?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  className?: string;
  onClick: () => void;
  children: ReactNode;
}

function RailButton({
  label,
  active = false,
  pressed,
  disabled = false,
  className = '',
  onClick,
  children,
}: RailButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      className={`w-8 h-8 rounded-lg border flex items-center justify-center transition cursor-pointer relative group disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
    >
      {active && (
        <span
          aria-hidden="true"
          className="absolute -left-[9px] top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-indigo-400"
        />
      )}
      {children}
      <span
        role="tooltip"
        className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150 absolute left-full ml-2.5 px-2 py-1 rounded-md bg-ui-tooltip border border-slate-700/80 text-[11px] font-medium text-slate-100 whitespace-nowrap shadow-xl z-50"
      >
        {label}
      </span>
    </button>
  );
}

export function ActivityRail({
  sidebarOpen,
  chatOpen,
  graphOpen,
  settingsOpen = false,
  syncing,
  onToggleSidebar,
  onToggleChat,
  onToggleGraph,
  onOpenNewNote,
  onOpenImport,
  onOpenSettings,
  onSyncVault,
}: ActivityRailProps) {
  return (
    <nav
      aria-label="Панель инструментов"
      className="hidden lg:flex w-12 shrink-0 h-full flex-col items-center justify-between border-r border-slate-800/90 bg-ui-rail select-none z-30"
    >
      {/* Top Brand Cell (aligned with h-11 headers across panes) */}
      <div className="h-11 w-full shrink-0 border-b border-slate-800/80 flex items-center justify-center relative group">
        <div className="w-7 h-7 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center">
          <BrainCircuit className="w-4 h-4 text-indigo-300" />
        </div>
        <span
          role="tooltip"
          className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-full ml-2.5 px-2 py-1 rounded-md bg-ui-tooltip border border-slate-700/80 text-[11px] font-semibold text-slate-100 whitespace-nowrap shadow-xl z-50"
        >
          Synapse Vault
        </span>
      </div>

      {/* Primary Actions Stack */}
      <div className="flex-1 flex flex-col items-center gap-1.5 pt-2.5 w-full">
        <RailButton
          label={sidebarOpen ? 'Скрыть панель блокнотов' : 'Показать панель блокнотов'}
          active={sidebarOpen}
          pressed={sidebarOpen}
          onClick={onToggleSidebar}
          className={
            sidebarOpen
              ? 'bg-slate-800/90 border-slate-700/80 text-slate-100 hover:bg-slate-700/80'
              : 'bg-transparent border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
          }
        >
          <PanelLeft className="w-4 h-4" />
        </RailButton>

        <RailButton
          label={chatOpen ? 'Скрыть чат' : 'Показать чат'}
          active={chatOpen}
          pressed={chatOpen}
          onClick={onToggleChat}
          className={
            chatOpen
              ? 'bg-slate-800/90 border-slate-700/80 text-slate-100 hover:bg-slate-700/80'
              : 'bg-transparent border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
          }
        >
          <MessageSquare className="w-4 h-4" />
        </RailButton>

        <RailButton
          label={graphOpen ? 'Закрыть граф связей' : 'Открыть граф связей'}
          active={graphOpen}
          pressed={graphOpen}
          onClick={onToggleGraph}
          className={
            graphOpen
              ? 'bg-indigo-600/25 border-indigo-400/50 text-indigo-200 hover:bg-indigo-600/35'
              : 'bg-transparent border-transparent text-slate-400 hover:text-indigo-200 hover:bg-indigo-500/15 hover:border-indigo-400/25'
          }
        >
          <Network className="w-4 h-4" />
        </RailButton>

        <div className="w-5 h-px bg-slate-800/90 my-1" />

        <RailButton
          label="Новая заметка"
          onClick={onOpenNewNote}
          className="bg-transparent border-transparent text-emerald-400/90 hover:text-emerald-300 hover:bg-emerald-500/15 hover:border-emerald-500/25"
        >
          <FilePlus2 className="w-4 h-4" />
        </RailButton>

        <RailButton
          label="Импорт чата"
          onClick={onOpenImport}
          className="bg-transparent border-transparent text-indigo-300/90 hover:text-indigo-200 hover:bg-indigo-500/15 hover:border-indigo-400/30"
        >
          <Import className="w-4 h-4" />
        </RailButton>
      </div>

      {/* Bottom Utility Stack */}
      <div className="shrink-0 flex flex-col items-center gap-1.5 py-2.5 w-full border-t border-slate-800/60">
        <RailButton
          label="Настройки"
          active={settingsOpen}
          pressed={settingsOpen}
          onClick={onOpenSettings}
          className={
            settingsOpen
              ? 'bg-indigo-600/25 border-indigo-400/50 text-indigo-200 hover:bg-indigo-600/35'
              : 'bg-transparent border-transparent text-slate-400 hover:text-indigo-200 hover:bg-indigo-500/15 hover:border-indigo-400/25'
          }
        >
          <Settings className="w-4 h-4" />
        </RailButton>

        <RailButton
          label="Синхронизировать с диском"
          disabled={syncing}
          onClick={() => void onSyncVault()}
          className="bg-transparent border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
        >
          <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin text-cyan-400' : ''}`} />
        </RailButton>
      </div>
    </nav>
  );
}
