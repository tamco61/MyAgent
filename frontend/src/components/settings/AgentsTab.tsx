import { useState } from 'react';
import { Pencil, Pin, Plus, Trash2 } from 'lucide-react';
import type { SkillDef } from '../../types';
import { SkillIcon } from '../../utils/skillIcons';

interface AgentsTabProps {
  allSkills: SkillDef[];
  pinnedSkills: string[];
  onTogglePinSkill: (skillId: string) => void;
  onCreateRole: () => void;
  onEditRole: (role: SkillDef) => void;
  onDeleteRole: (roleId: string) => Promise<void>;
}

export function AgentsTab({
  allSkills,
  pinnedSkills,
  onTogglePinSkill,
  onCreateRole,
  onEditRole,
  onDeleteRole,
}: AgentsTabProps) {
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleDelete = async (role: SkillDef) => {
    if (role.is_fallback || deletingId) return;
    const confirmed = window.confirm(`Удалить агента / роль «${role.name}»?`);
    if (!confirmed) return;

    setDeletingId(role.id);
    setError(null);
    try {
      await onDeleteRole(role.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить роль');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs text-slate-400 leading-relaxed">
          Создавайте и настраивайте специализированных агентов с собственными системными промптами,
          папками и ключевыми словами автоподбора.
        </p>
        <button
          type="button"
          onClick={onCreateRole}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white shrink-0 transition cursor-pointer shadow-sm"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Добавить агента</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {allSkills.length === 0 ? (
        <div className="rounded-xl bg-ui-input border border-slate-800 p-6 text-center text-xs text-slate-400">
          Роли ещё не созданы. Нажмите «Добавить агента», чтобы создать первую специализацию.
        </div>
      ) : (
        <div className="space-y-2">
          {allSkills.map((sk) => {
            const isPinned = pinnedSkills.includes(sk.id);
            const isDeleting = deletingId === sk.id;

            return (
              <div
                key={sk.id}
                className={`rounded-xl border p-3 transition space-y-2 ${
                  isPinned
                    ? 'bg-indigo-500/12 border-indigo-400/50'
                    : 'bg-ui-input border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-slate-800/80 border border-slate-700/60 flex items-center justify-center shrink-0 mt-0.5">
                      <SkillIcon name={sk.icon} className="w-4 h-4 text-cyan-300" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {sk.name}
                        </span>
                        {sk.is_fallback && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700/70 text-[10px] font-medium text-slate-300">
                            Базовая
                          </span>
                        )}
                        {isPinned && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/40 text-[10px] font-medium text-indigo-100">
                            <Pin className="w-2.5 h-2.5" />
                            Закреплена
                          </span>
                        )}
                      </div>
                      {sk.description && (
                        <p className="text-[11px] text-slate-400 leading-snug">
                          {sk.description}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onTogglePinSkill(sk.id)}
                      title={isPinned ? 'Открепить в чате' : 'Закрепить в чате'}
                      aria-label={isPinned ? `Открепить ${sk.name}` : `Закрепить ${sk.name}`}
                      className={`p-1.5 rounded-lg border text-xs transition cursor-pointer ${
                        isPinned
                          ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200 hover:bg-indigo-500/30'
                          : 'bg-transparent border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/70'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onEditRole(sk)}
                      title={`Редактировать «${sk.name}»`}
                      aria-label={`Редактировать ${sk.name}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>

                    {!sk.is_fallback && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(sk)}
                        disabled={isDeleting}
                        title={`Удалить «${sk.name}»`}
                        aria-label={`Удалить ${sk.name}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 disabled:opacity-40 transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {(sk.folders.length > 0 || sk.keywords.length > 0) && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800/70">
                    {sk.folders.map((folder) => (
                      <span
                        key={`f-${folder}`}
                        className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-[10px] font-mono text-amber-200"
                      >
                        {folder}/
                      </span>
                    ))}
                    {sk.keywords.slice(0, 6).map((kw) => (
                      <span
                        key={`k-${kw}`}
                        className="px-1.5 py-0.5 rounded bg-slate-800/70 border border-slate-700/60 text-[10px] text-slate-300"
                      >
                        #{kw}
                      </span>
                    ))}
                    {sk.keywords.length > 6 && (
                      <span className="text-[10px] text-slate-500">
                        +{sk.keywords.length - 6}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
