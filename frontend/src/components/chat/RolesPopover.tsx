import { forwardRef } from 'react';
import { Pencil, Pin, Plus, Settings } from 'lucide-react';
import type { SkillDef, SpecializationState } from '../../types';
import { SkillIcon } from '../../utils/skillIcons';

interface RolesPopoverProps {
  allSkills: SkillDef[];
  pinnedSkills: string[];
  specialization: SpecializationState;
  hasContextRules: boolean;
  onTogglePinSkill: (skillId: string) => void;
  onClearPinnedSkills: () => void;
  onCreateRole: () => void;
  onEditRole: (role: SkillDef) => void;
  onOpenNote: (path: string) => void;
  onCloseMenu: () => void;
}

export const RolesPopover = forwardRef<HTMLDivElement, RolesPopoverProps>(
  function RolesPopover(
    {
      allSkills,
      pinnedSkills,
      specialization,
      hasContextRules,
      onTogglePinSkill,
      onClearPinnedSkills,
      onCreateRole,
      onEditRole,
      onOpenNote,
      onCloseMenu,
    },
    ref
  ) {
    return (
      <div
        ref={ref}
        className="absolute left-0 bottom-full mb-2 w-full sm:w-[370px] max-w-full rounded-xl bg-[#131824] border border-slate-700/80 shadow-2xl p-3 z-50 space-y-2.5"
      >
        {/* Header & Mode */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-100">
                Роли агента
              </span>
              {pinnedSkills.length === 0 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-800 text-slate-300">
                  Автоподбор
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {pinnedSkills.length > 0 && (
                <button
                  type="button"
                  onClick={onClearPinnedSkills}
                  className="text-[11px] text-indigo-300 hover:text-indigo-200 hover:underline cursor-pointer transition"
                >
                  Сбросить в Авто
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onCloseMenu();
                  onCreateRole();
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-[11px] font-medium text-indigo-100 cursor-pointer transition"
              >
                <Plus className="w-3 h-3" />
                <span>Новая</span>
              </button>
            </div>
          </div>
          <p className="text-[11px] text-slate-400 leading-snug">
            {pinnedSkills.length === 0
              ? 'Агент сам выбирает стиль ответа по блокноту и вопросу. Нажмите на роль, чтобы закрепить её постоянно.'
              : 'Закреплённые роли активны всегда; остальные могут подключаться по теме блокнота.'}
          </p>
        </div>

        {/* Unified Roles List */}
        <div className="max-h-[340px] overflow-y-auto space-y-1.5 pr-0.5">
          {allSkills.map((sk) => {
            const isPinnedByUser = pinnedSkills.includes(sk.id);
            const activeEntry = specialization.active_skills.find((a) => a.id === sk.id);
            const isPinnedByNotebook = Boolean(activeEntry?.pinned && !isPinnedByUser);
            const isAutoActive = Boolean(activeEntry && !isPinnedByUser && !isPinnedByNotebook);

            return (
              <div
                key={sk.id}
                className={`group w-full rounded-lg border transition flex items-start gap-1.5 p-2.5 ${
                  isPinnedByUser
                    ? 'bg-indigo-500/15 border-indigo-400/45'
                    : isPinnedByNotebook
                      ? 'bg-amber-500/10 border-amber-500/35'
                      : isAutoActive
                        ? 'bg-slate-800/75 border-cyan-500/30'
                        : 'bg-slate-900/55 border-slate-800/80 hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onTogglePinSkill(sk.id)}
                  className="flex-1 min-w-0 text-left flex items-start gap-2.5 cursor-pointer"
                >
                  <SkillIcon
                    name={sk.icon}
                    className="w-3.5 h-3.5 text-cyan-300 mt-0.5 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-100 truncate">
                        {sk.name}
                      </span>
                      {isPinnedByUser ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/25 text-[10px] font-medium text-indigo-100 shrink-0">
                          <Pin className="w-2.5 h-2.5" />
                          Закреплена
                        </span>
                      ) : isPinnedByNotebook ? (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px] font-medium text-amber-200 shrink-0">
                          Из _context.md
                        </span>
                      ) : isAutoActive ? (
                        <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-[10px] font-medium text-cyan-200 shrink-0">
                          Авто
                        </span>
                      ) : (
                        <Pin className="w-3 h-3 text-slate-500 opacity-0 group-hover:opacity-100 transition shrink-0" />
                      )}
                    </div>
                    {sk.description && (
                      <p className="text-[10px] text-slate-400 line-clamp-2 leading-snug">
                        {sk.description}
                      </p>
                    )}
                    {activeEntry?.reason && !isPinnedByUser && (
                      <div
                        className={`text-[10px] truncate ${
                          isPinnedByNotebook ? 'text-amber-300/80' : 'text-cyan-300/80'
                        }`}
                      >
                        Активна: {activeEntry.reason}
                      </div>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onCloseMenu();
                    onEditRole(sk);
                  }}
                  title={`Редактировать роль «${sk.name}»`}
                  aria-label={`Редактировать роль ${sk.name}`}
                  className="p-1 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-700/70 opacity-85 group-hover:opacity-100 focus:opacity-100 transition cursor-pointer shrink-0"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Active _context.md Rules */}
        {hasContextRules && (
          <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200">
              <Settings className="w-3 h-3 text-amber-400 shrink-0" />
              <span>Правила блокнота</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {specialization.context_files.map((cf) => (
                <button
                  key={cf}
                  type="button"
                  onClick={() => {
                    onOpenNote(cf);
                    onCloseMenu();
                  }}
                  title={`Открыть ${cf}`}
                  className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 font-mono text-[10px] text-amber-200 cursor-pointer transition"
                >
                  {cf}
                </button>
              ))}
            </div>
            {specialization.notebook_rules ? (
              <pre className="text-[10px] font-mono text-slate-300 bg-[#090c12] rounded p-2 whitespace-pre-wrap max-h-28 overflow-y-auto">
                {specialization.notebook_rules}
              </pre>
            ) : (
              <p className="text-[10px] text-slate-400">
                Правила загружены из контекста блокнота.
              </p>
            )}
          </div>
        )}
      </div>
    );
  }
);
