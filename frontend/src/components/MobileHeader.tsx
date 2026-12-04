import { BrainCircuit, FilePlus2, Import, Network, Settings } from 'lucide-react';
import type { MobilePane } from '../hooks/useWorkspaceLayout';
import type { CenterMode } from '../types';

interface MobileHeaderProps {
  notesCount: number;
  showCenter: boolean;
  centerMode: CenterMode;
  mobilePane: MobilePane;
  onSelectPane: (pane: MobilePane) => void;
  onToggleGraph: () => void;
  onOpenNewNote: () => void;
  onOpenImport: () => void;
  onOpenSettings: () => void;
}

export function MobileHeader({
  notesCount,
  showCenter,
  centerMode,
  mobilePane,
  onSelectPane,
  onToggleGraph,
  onOpenNewNote,
  onOpenImport,
  onOpenSettings,
}: MobileHeaderProps) {
  const graphOpen = centerMode === 'graph';

  return (
    <header className="lg:hidden shrink-0 border-b border-slate-800/90 bg-ui-header/95 backdrop-blur z-30">
      {/* Row 1: Brand & Quick Actions */}
      <div className="px-3 py-1.5 flex items-center justify-between gap-2 border-b border-slate-800/60">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center">
            <BrainCircuit className="w-4 h-4 text-indigo-300" />
          </div>
          <span className="font-semibold text-sm tracking-tight text-slate-100">
            Synapse Vault
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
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
            title="Новая заметка"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700/80 text-xs font-medium text-slate-100 transition cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden sm:inline">+ Заметка</span>
          </button>

          <button
            type="button"
            onClick={onOpenImport}
            title="Импорт чата"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600/90 hover:bg-indigo-500 border border-indigo-400/30 text-xs font-medium text-white transition cursor-pointer shadow-sm"
          >
            <Import className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Импорт чата</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Настройки"
            aria-label="Настройки"
            className="inline-flex items-center justify-center p-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700/80 text-slate-300 hover:text-slate-100 transition cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Row 2: Pane Switcher */}
      <div className="px-3 py-1.5 flex gap-1.5 text-xs bg-ui-header">
        <button
          type="button"
          onClick={() => onSelectPane('sidebar')}
          className={`flex-1 py-1 rounded-md font-medium transition cursor-pointer ${
            mobilePane === 'sidebar'
              ? 'bg-slate-800 text-slate-100'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Vault ({notesCount})
        </button>
        {showCenter && (
          <button
            type="button"
            onClick={() => onSelectPane('workspace')}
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
          onClick={() => onSelectPane('chat')}
          className={`flex-1 py-1 rounded-md font-medium transition cursor-pointer ${
            mobilePane === 'chat'
              ? 'bg-indigo-600/80 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Чат
        </button>
      </div>
    </header>
  );
}
