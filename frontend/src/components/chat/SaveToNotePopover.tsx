import { useState, type FormEvent } from 'react';
import { Check, X } from 'lucide-react';
import { suggestPathFromTitle } from '../../utils/wikilinks';

function suggestHeadingFromContent(content: string): string {
  const firstLine = content
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').replace(/[*_`]/g, '').trim())
    .find((l) => l.length > 4);
  if (!firstLine) return 'Инсайт из диалога';
  return firstLine.slice(0, 48);
}

interface SaveToNotePopoverProps {
  messageContent: string;
  messageModel?: string;
  activeNotePath: string | null;
  folders: string[];
  onSave: (payload: {
    path: string;
    content: string;
    heading?: string | null;
    author_model?: string | null;
  }) => Promise<string>;
  onOpenNote: (path: string) => void;
  onClose: () => void;
}

export function SaveToNotePopover({
  messageContent,
  messageModel,
  activeNotePath,
  folders,
  onSave,
  onOpenNote,
  onClose,
}: SaveToNotePopoverProps) {
  const [targetMode, setTargetMode] = useState<'active' | 'new'>(
    activeNotePath ? 'active' : 'new'
  );
  const [folder, setFolder] = useState(() =>
    activeNotePath && activeNotePath.includes('/') ? activeNotePath.split('/')[0] : ''
  );
  const [noteTitle, setNoteTitle] = useState(() => suggestHeadingFromContent(messageContent));
  const [heading, setHeading] = useState('Выжимка из диалога');
  const [saving, setSaving] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const targetPath =
        targetMode === 'active' && activeNotePath
          ? activeNotePath
          : suggestPathFromTitle(noteTitle || 'Dialog_Insight', folder);

      const finalPath = await onSave({
        path: targetPath,
        content: messageContent,
        heading: heading.trim() || null,
        author_model: messageModel || null,
      });
      setSavedPath(finalPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  };

  if (savedPath) {
    return (
      <div className="mt-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 text-emerald-200 min-w-0">
          <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">
            Сохранено в <span className="font-mono">{savedPath}</span>
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onOpenNote(savedPath)}
            className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-100 text-[11px] cursor-pointer"
          >
            Открыть
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-0.5 text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSave}
      className="mt-2 rounded-xl bg-[#0e131d] border border-slate-700/80 p-3 space-y-2.5 text-xs"
    >
      <div className="flex items-center justify-between">
        <span className="font-medium text-slate-200">Сохранить ответ в заметку</span>
        <button
          type="button"
          onClick={onClose}
          className="text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          disabled={!activeNotePath}
          onClick={() => setTargetMode('active')}
          className={`px-2 py-1.5 rounded-lg border text-[11px] text-left truncate transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            targetMode === 'active'
              ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-100'
              : 'bg-slate-900 border-slate-800 text-slate-400'
          }`}
          title={activeNotePath || 'Сначала откройте заметку'}
        >
          В открытую заметку
        </button>
        <button
          type="button"
          onClick={() => setTargetMode('new')}
          className={`px-2 py-1.5 rounded-lg border text-[11px] text-left transition cursor-pointer ${
            targetMode === 'new'
              ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-100'
              : 'bg-slate-900 border-slate-800 text-slate-400'
          }`}
        >
          Новая заметка
        </button>
      </div>

      {targetMode === 'active' && activeNotePath ? (
        <div className="text-[11px] font-mono text-slate-300 bg-[#090c12] border border-slate-800 rounded px-2.5 py-1.5 truncate">
          → {activeNotePath}
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex gap-1.5">
            {folders.length > 0 && (
              <select
                value={folder === '' ? '' : folders.includes(folder) ? folder : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') setFolder(e.target.value);
                }}
                className="px-2 py-1.5 rounded-lg bg-[#090c12] border border-slate-700/80 text-[11px] text-slate-100 focus:outline-none focus:border-indigo-500"
              >
                <option value="">Корень Vault</option>
                {folders.map((f) => (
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
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#090c12] border border-slate-700/80 text-[11px] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <input
            type="text"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Название заметки"
            className="w-full px-2.5 py-1.5 rounded-lg bg-[#090c12] border border-slate-700/80 text-[11px] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
      )}

      <div>
        <input
          type="text"
          value={heading}
          onChange={(e) => setHeading(e.target.value)}
          placeholder="Заголовок секции (необязательно)"
          className="w-full px-2.5 py-1.5 rounded-lg bg-[#090c12] border border-slate-700/80 text-[11px] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
        />
      </div>

      {error && <div className="text-[11px] text-rose-300">{error}</div>}

      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1 rounded-md text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          Отмена
        </button>
        <button
          type="submit"
          disabled={saving}
          className="px-3 py-1 rounded-md text-[11px] font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer"
        >
          {saving ? 'Сохраняю...' : 'Сохранить'}
        </button>
      </div>
    </form>
  );
}
