import { useEffect, useState } from 'react';
import { Sparkles, Trash2, X } from 'lucide-react';
import type { SkillDef, SkillUpsertPayload } from '../types';
import { SKILL_ICON_OPTIONS, SkillIcon } from '../utils/skillIcons';

interface RoleModalProps {
  open: boolean;
  role: SkillDef | null;
  folders: string[];
  onClose: () => void;
  onSave: (
    payload: SkillUpsertPayload,
    opts: { roleId?: string; pinAfterCreate?: boolean }
  ) => Promise<void>;
  onDelete?: (roleId: string) => Promise<void>;
}

function splitCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function RoleModal({
  open,
  role,
  folders,
  onClose,
  onSave,
  onDelete,
}: RoleModalProps) {
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('sparkles');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [foldersRaw, setFoldersRaw] = useState('');
  const [keywordsRaw, setKeywordsRaw] = useState('');
  const [pinAfterCreate, setPinAfterCreate] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (role) {
      setName(role.name);
      setIcon(role.icon || 'sparkles');
      setDescription(role.description || '');
      setInstructions(role.instructions || '');
      setFoldersRaw((role.folders || []).join(', '));
      setKeywordsRaw((role.keywords || []).join(', '));
    } else {
      setName('');
      setIcon('sparkles');
      setDescription('');
      setInstructions('');
      setFoldersRaw('');
      setKeywordsRaw('');
      setPinAfterCreate(true);
    }
    setError(null);
  }, [open, role]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const currentFolders = splitCommaList(foldersRaw).map((f) => f.toLowerCase());
  const mergedFolderSuggestions = Array.from(
    new Set(folders.map((f) => f.split('/')[0]?.trim()).filter(Boolean))
  );

  const toggleFolderHint = (folderName: string) => {
    const clean = folderName.trim().toLowerCase();
    if (!clean) return;
    const list = splitCommaList(foldersRaw);
    const exists = list.some((item) => item.toLowerCase() === clean);
    const next = exists
      ? list.filter((item) => item.toLowerCase() !== clean)
      : [...list, folderName.trim().toLowerCase()];
    setFoldersRaw(next.join(', '));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Укажите название роли.');
      return;
    }
    if (!instructions.trim()) {
      setError('Укажите инструкции (системный промпт) для роли.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSave(
        {
          name: name.trim(),
          icon,
          description: description.trim(),
          folders: splitCommaList(foldersRaw),
          keywords: splitCommaList(keywordsRaw),
          instructions: instructions.trim(),
        },
        {
          roleId: role?.id,
          pinAfterCreate: !role && pinAfterCreate,
        }
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить роль');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!role || role.is_fallback || !onDelete || deleting) return;
    const confirmed = window.confirm(`Удалить роль «${role.name}»?`);
    if (!confirmed) return;

    setDeleting(true);
    setError(null);
    try {
      await onDelete(role.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось удалить роль');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={role ? `Редактировать роль: ${role.name}` : 'Новая роль агента'}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-ui-elevated border border-slate-700/80 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              {role ? `Редактировать роль: ${role.name}` : 'Новая роль агента'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="p-5 space-y-3.5 overflow-y-auto flex-1 min-h-0">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Название роли
            </label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Например: Строгий научный рецензент"
              className="w-full px-3 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Иконка
            </label>
            <div className="flex flex-wrap gap-1.5">
              {SKILL_ICON_OPTIONS.map((opt) => {
                const active = icon === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setIcon(opt.id)}
                    title={opt.label}
                    aria-label={opt.label}
                    className={`w-8 h-8 rounded-lg border inline-flex items-center justify-center transition cursor-pointer ${
                      active
                        ? 'bg-indigo-500/25 border-indigo-400 text-indigo-200'
                        : 'bg-ui-canvas border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-700'
                    }`}
                  >
                    <SkillIcon name={opt.id} className="w-4 h-4" />
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Краткое описание (видно в списке ролей)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Например: Проверяет тезисы на доказательность, источники и логические скачки"
              className="w-full px-3 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Инструкции / системный промпт роли
            </label>
            <textarea
              rows={6}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder={'# Как отвечать в этой роли\n\n1. Сразу выделяй сильные и слабые аргументы...\n2. Требуй проверяемые факты и ссылки на заметки...'}
              className="w-full px-3 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono leading-relaxed resize-y"
            />
          </div>

          <div className="rounded-xl bg-ui-canvas border border-slate-800/90 p-3 space-y-2.5">
            <div className="text-[11px] font-medium text-slate-300">
              Автоподбор (необязательно)
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Блокноты / папки (через запятую)
              </label>
              <input
                type="text"
                value={foldersRaw}
                onChange={(e) => setFoldersRaw(e.target.value)}
                placeholder="Например: economics, research"
                className="w-full px-2.5 py-1.5 rounded-lg bg-ui-elevated border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
              {mergedFolderSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {mergedFolderSuggestions.map((f) => {
                    const selected = currentFolders.includes(f.toLowerCase());
                    return (
                      <button
                        key={f}
                        type="button"
                        onClick={() => toggleFolderHint(f)}
                        className={`px-2 py-0.5 rounded-md border text-[10px] transition cursor-pointer ${
                          selected
                            ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-100'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {f}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Ключевые слова (через запятую)
              </label>
              <input
                type="text"
                value={keywordsRaw}
                onChange={(e) => setKeywordsRaw(e.target.value)}
                placeholder="Например: статья, гипотеза, критика, метрика"
                className="w-full px-2.5 py-1.5 rounded-lg bg-ui-elevated border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          {!role && (
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={pinAfterCreate}
                onChange={(e) => setPinAfterCreate(e.target.checked)}
                className="rounded border-slate-700 bg-ui-canvas text-indigo-500 focus:ring-indigo-500"
              />
              <span>Сразу закрепить роль в чате</span>
            </label>
          )}

          {error && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}
          </div>

          <div className="px-5 py-3 border-t border-slate-800/80 bg-ui-elevated shrink-0 flex items-center justify-between gap-2">
            <div className="min-w-0">
              {role && (
                role.is_fallback ? (
                  <span className="text-[11px] text-slate-400">
                    Базовая роль (нельзя удалить)
                  </span>
                ) : (
                  onDelete && (
                    <button
                      type="button"
                      onClick={() => void handleDelete()}
                      disabled={deleting || submitting}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-rose-300 hover:text-rose-200 hover:bg-rose-500/15 disabled:opacity-50 cursor-pointer transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deleting ? 'Удаляю...' : 'Удалить роль'}</span>
                    </button>
                  )
                )
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-lg text-xs text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer transition"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={submitting || deleting}
                className="px-4 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer transition"
              >
                {submitting ? 'Сохраняю...' : role ? 'Сохранить' : 'Создать роль'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
