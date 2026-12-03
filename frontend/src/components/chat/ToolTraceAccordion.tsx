import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Wrench } from 'lucide-react';
import type { ChatMessage } from '../../types';

export function ToolTraceAccordion({ toolCalls }: { toolCalls: ChatMessage['tool_calls'] }) {
  const hasRunning = toolCalls.some((t) => t.status === 'running');
  const [open, setOpen] = useState(hasRunning);

  useEffect(() => {
    if (hasRunning) setOpen(true);
  }, [hasRunning]);

  const runningTool = toolCalls.find((t) => t.status === 'running');

  return (
    <div className="rounded-lg bg-slate-900/70 border border-slate-800/70 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 transition cursor-pointer"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {hasRunning ? (
            <Loader2 className="w-3 h-3 animate-spin text-cyan-400 shrink-0" />
          ) : (
            <Wrench className="w-3 h-3 text-slate-400 shrink-0" />
          )}
          <span className="font-medium truncate">
            Шаги агента · {toolCalls.length}
          </span>
          {runningTool && (
            <span className="text-[10px] font-mono text-cyan-300 truncate">
              {runningTool.name}...
            </span>
          )}
        </div>
        {open ? (
          <ChevronDown className="w-3 h-3 text-slate-500 shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-slate-500 shrink-0" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-800/70 divide-y divide-slate-800/50 max-h-56 overflow-y-auto">
          {toolCalls.map((tc, idx) => (
            <div key={`${tc.call_id}-${idx}`} className="px-2.5 py-2 text-[11px] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-medium text-indigo-300 truncate">
                  {tc.name}
                </span>
                <span
                  className={`text-[10px] px-1.5 rounded-full border shrink-0 ${
                    tc.status === 'running'
                      ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                      : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {tc.status === 'running' ? 'выполняется' : 'готово'}
                </span>
              </div>
              {tc.arguments && (
                <div className="font-mono text-[10px] text-slate-400 bg-[#090c12] rounded px-2 py-1 overflow-x-auto whitespace-pre-wrap break-all">
                  {tc.arguments}
                </div>
              )}
              {tc.output_preview && (
                <div className="font-mono text-[10px] text-slate-400/90 bg-[#070a0f] border border-slate-800/60 rounded px-2 py-1 max-h-24 overflow-y-auto whitespace-pre-wrap break-words">
                  {tc.output_preview}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
