import { BrainCircuit, FilePlus2, Import, Network, PanelLeft, PanelRight } from 'lucide-react';

interface HeaderBarProps {
  sidebarOpen: boolean;
  chatOpen: boolean;
  graphOpen: boolean;
  onToggleSidebar: () => void;
  onToggleChat: () => void;
  onToggleGraph: () => void;
  onOpenNewNote: () => void;
  onOpenImport: () => void;
}

export function HeaderBar({
  sidebarOpen,
  chatOpen,
  graphOpen,
  onToggleSidebar,
  onToggleChat,
  onToggleGraph,
  onOpenNewNote,
  onOpenImport,
}: HeaderBarProps) {
  return (
    <header className="min-h-12 shrink-0 border-b border-slate-800/90 bg-[#0f131c]/95 backdrop-blur px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 z-30">
      {/* Left: Sidebar Toggle & Brand Badge */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-pressed={sidebarOpen}
          title={sidebarOpen ? 'Скрыть панель блокнотов' : 'Показать панель блокнотов'}
          aria-label={sidebarOpen ? 'Скрыть панель блокнотов' : 'Показать панель блокнотов'}
          className={`hidden lg:inline-flex items-center justify-center w-7 h-7 rounded-lg border transition cursor-pointer ${
            sidebarOpen
              ? 'bg-slate-800/90 border-slate-700/80 text-slate-100 hover:bg-slate-700'
              : 'bg-transparent border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
          }`}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="w-7 h-7 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center">
          <BrainCircuit className="w-4 h-4 text-indigo-300" />
        </div>
        <span className="font-semibold text-sm tracking-tight text-slate-100">
          Synapse Vault
        </span>
      </div>

      {/* Right: Action Buttons & Chat Toggle */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleGraph}
          title={graphOpen ? 'Закрыть граф связей' : 'Открыть граф связей'}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition cursor-pointer ${
            graphOpen
              ? 'bg-indigo-600/25 border-indigo-400/50 text-indigo-100'
              : 'bg-slate-800/90 hover:bg-slate-700 border-slate-700/80 text-slate-100'
          }`}
        >
          <Network className="w-3.5 h-3.5 text-indigo-300" />
          <span className="hidden sm:inline">Граф</span>
        </button>

        <button
          type="button"
          onClick={onOpenNewNote}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700/80 text-xs font-medium text-slate-100 transition cursor-pointer"
        >
          <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />
          <span className="hidden sm:inline">+ Заметка</span>
        </button>

        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600/90 hover:bg-indigo-500 border border-indigo-400/30 text-xs font-medium text-white transition cursor-pointer shadow-sm"
        >
          <Import className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Импорт чата</span>
        </button>

        <div className="hidden lg:block w-px h-5 bg-slate-800 mx-0.5" />

        <button
          type="button"
          onClick={onToggleChat}
          aria-pressed={chatOpen}
          title={chatOpen ? 'Скрыть чат' : 'Показать чат'}
          aria-label={chatOpen ? 'Скрыть чат' : 'Показать чат'}
          className={`hidden lg:inline-flex items-center justify-center w-7 h-7 rounded-lg border transition cursor-pointer ${
            chatOpen
              ? 'bg-slate-800/90 border-slate-700/80 text-slate-100 hover:bg-slate-700'
              : 'bg-transparent border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
          }`}
        >
          <PanelRight className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}
