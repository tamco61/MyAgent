import { BrainCircuit, FilePlus2, Import } from 'lucide-react';

interface HeaderBarProps {
  onOpenNewNote: () => void;
  onOpenImport: () => void;
}

export function HeaderBar({ onOpenNewNote, onOpenImport }: HeaderBarProps) {
  return (
    <header className="min-h-12 shrink-0 border-b border-slate-800/90 bg-[#0f131c]/95 backdrop-blur px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 z-30">
      {/* Left: Brand Badge */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="w-7 h-7 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center">
          <BrainCircuit className="w-4 h-4 text-indigo-300" />
        </div>
        <span className="font-semibold text-sm tracking-tight text-slate-100">
          Synapse Vault
        </span>
      </div>

      {/* Right: Action Buttons */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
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
      </div>
    </header>
  );
}
