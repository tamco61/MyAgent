import { useEffect, useRef, useState } from 'react';
import { FileUp, Import, X } from 'lucide-react';

interface ImportModalProps {
  open: boolean;
  folders: string[];
  onClose: () => void;
  onImport: (payload: {
    title: string;
    raw_text: string;
    folder: string;
    tags: string[];
  }) => Promise<void>;
}

export function ImportModal({ open, folders, onClose, onImport }: ImportModalProps) {
  const [title, setTitle] = useState('');
  const [folder, setFolder] = useState('');
  const [tagsRaw, setTagsRaw] = useState('imported-chat');
  const [rawText, setRawText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const mergedFolders = Array.from(new Set(folders)).filter(Boolean);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawText(text);
      if (!title.trim()) {
        const cleanName = file.name.replace(/\.(md|txt|json)$/i, '').replace(/[_-]+/g, ' ');
        setTitle(cleanName);
      }
      setError(null);
    } catch {
      setError('Не удалось прочитать выбранный файл.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawText.trim()) {
      setError('Вставьте текст чата, JSON-экспорт или выберите файл.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean);
      await onImport({
        title: title.trim(),
        raw_text: rawText,
        folder: folder.trim(),
        tags,
      });
      setTitle('');
      setRawText('');
      setTagsRaw('imported-chat');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка импорта');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Импорт длинного чата или документа в Vault"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-ui-elevated border border-slate-700/80 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center">
              <Import className="w-4 h-4 text-indigo-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Импорт длинного чата или документа в Vault
              </h2>
              <p className="text-[11px] text-slate-400">
                Поддерживаются транскрипты Gemini / ChatGPT / Claude, JSON-экспорт и обычный Markdown
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Название заметки
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Например: Разбор из Gemini"
                className="w-full px-3 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Папка (блокнот)
              </label>
              <div className="flex gap-1.5">
                {mergedFolders.length > 0 && (
                  <select
                    value={folder === '' ? '' : mergedFolders.includes(folder) ? folder : '__custom__'}
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') setFolder(e.target.value);
                    }}
                    className="px-2.5 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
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
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Теги <span className="text-slate-500">(через запятую)</span>
            </label>
            <input
              type="text"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="imported-chat, research"
              className="w-full px-3 py-2 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-300">
                Содержимое диалога или JSON
              </label>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,.txt,.json"
                  onChange={handleFilePick}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 cursor-pointer transition"
                >
                  <FileUp className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Загрузить .md / .txt / .json</span>
                </button>
              </div>
            </div>
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={10}
              placeholder={
                'Вставьте скопированный чат из Gemini / ChatGPT (например: "You said: ... Gemini said: ...") или JSON-экспорт...'
              }
              className="w-full px-3 py-2.5 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono leading-relaxed resize-y"
            />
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
              className="px-3.5 py-2 rounded-lg text-xs text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer transition"
            >
              {submitting ? 'Импорт и индексация...' : 'Импортировать в Vault'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
