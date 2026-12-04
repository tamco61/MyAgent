import { useEffect, useState } from 'react';
import { FilePlus2, X } from 'lucide-react';
import { suggestPathFromTitle } from '../utils/wikilinks';

interface NewNoteModalProps {
  open: boolean;
  initialTitle?: string;
  initialFolder?: string;
  folders: string[];
  onClose: () => void;
  onCreate: (path: string, content: string) => Promise<void>;
}

export function NewNoteModal({
  open,
  initialTitle = '',
  initialFolder = '',
  folders,
  onClose,
  onCreate,
}: NewNoteModalProps) {
  const [title, setTitle] = useState(initialTitle);
  const [folder, setFolder] = useState(initialFolder);
  const [tagsRaw, setTagsRaw] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTitle(initialTitle);
      setFolder(initialFolder || '');
      setTagsRaw('');
      setError(null);
    }
  }, [open, initialTitle, initialFolder]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const mergedFolders = Array.from(new Set(folders)).filter(Boolean);
  const previewPath = suggestPathFromTitle(title || 'Новая заметка', folder);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Укажите название заметки.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const targetPath = suggestPathFromTitle(cleanTitle, folder);
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean);
      const fmLines = ['---', `title: ${JSON.stringify(cleanTitle)}`];
      if (tags.length > 0) {
        fmLines.push(`tags: [${tags.map((t) => JSON.stringify(t)).join(', ')}]`);
      }
      fmLines.push('---', '', `# ${cleanTitle}`, '', '');
      await onCreate(targetPath, fmLines.join('\n'));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать заметку');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Новая заметка в Vault"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-ui-elevated border border-slate-700/80 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FilePlus2 className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-100">Новая заметка в Vault</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Заголовок заметки
            </label>
            <input
              type="text"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Например: Конспект лекции"
              className="w-full px-3 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Папка
            </label>
            <div className="flex gap-1.5">
              {mergedFolders.length > 0 && (
                <select
                  value={folder === '' ? '' : mergedFolders.includes(folder) ? folder : '__custom__'}
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') setFolder(e.target.value);
                  }}
                  className="px-2.5 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                >
                  <option value="">Корень Vault</option>
                  {mergedFolders.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                  <option value="__custom__">Другая...</option>
                </select>
              )}
              <input
                type="text"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                placeholder="Папка (необязательно)"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Теги <span className="text-slate-500">(необязательно, через запятую)</span>
            </label>
            <input
              type="text"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="research, notes"
              className="w-full px-3 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-mono"
            />
          </div>

          <div className="text-[11px] text-slate-400 bg-slate-900/80 border border-slate-800 rounded-lg px-3 py-1.5 font-mono truncate">
            Путь: <span className="text-slate-200">{previewPath}</span>
          </div>

          {error && (
            <div className="text-xs rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer transition"
            >
              {submitting ? 'Создание...' : 'Создать заметку'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
