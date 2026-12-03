import { useEffect, useRef, useState } from 'react';
import {
  BrainCircuit,
  Check,
  ChevronDown,
  Cpu,
  Database,
  Eye,
  EyeOff,
  FilePlus2,
  Import,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { listProviderModels } from '../api';
import type { ProviderName, ProviderStatus, ProviderUpdatePayload, RagStats } from '../types';

interface HeaderBarProps {
  provider: ProviderStatus | null;
  ragStats: RagStats | null;
  reindexing: boolean;
  onUpdateProvider: (payload: ProviderUpdatePayload) => Promise<void>;
  onReindex: () => Promise<void>;
  onOpenNewNote: () => void;
  onOpenImport: () => void;
}

const DEFAULT_BASE_URLS: Record<ProviderName, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  yandex: 'https://ai.api.cloud.yandex.net/v1',
  cloudru: 'https://foundation-models.api.cloud.ru/v1',
  ollama: 'http://localhost:11434/v1',
  custom: '',
};

export function HeaderBar({
  provider,
  ragStats,
  reindexing,
  onUpdateProvider,
  onReindex,
  onOpenNewNote,
  onOpenImport,
}: HeaderBarProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [draftProvider, setDraftProvider] = useState<ProviderName>('gemini');
  const [draftModel, setDraftModel] = useState('');
  const [draftBaseUrl, setDraftBaseUrl] = useState('');
  const [draftFolderId, setDraftFolderId] = useState('');
  const [draftApiKey, setDraftApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [clearSessionKey, setClearSessionKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const popoverRef = useRef<HTMLDivElement>(null);

  const syncDraftFromStatus = (status: ProviderStatus | null) => {
    if (!status) return;
    setDraftProvider(status.provider);
    if (status.provider === 'yandex' && status.project && status.model.startsWith(`gpt://${status.project}/`)) {
      setDraftModel(status.model.slice(`gpt://${status.project}/`.length));
    } else {
      setDraftModel(status.model);
    }
    setDraftBaseUrl(
      status.provider === 'custom' || status.provider === 'ollama' || status.provider === 'cloudru'
        ? status.base_url
        : ''
    );
    setDraftFolderId(status.project ?? '');
    setDraftApiKey('');
    setClearSessionKey(false);
    setSaveError(null);
    setAvailableModels([]);
  };

  useEffect(() => {
    if (popoverOpen) {
      syncDraftFromStatus(provider);
    }
  }, [popoverOpen, provider]);

  useEffect(() => {
    if (!popoverOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [popoverOpen]);

  const handleSelectPreset = (id: ProviderName) => {
    setDraftProvider(id);
    const preset = provider?.presets.find((p) => p.id === id);
    if (provider && id === provider.provider) {
      syncDraftFromStatus(provider);
      return;
    }
    setDraftModel(preset?.default_model ?? '');
    setDraftBaseUrl(
      id === 'ollama' || id === 'cloudru' ? DEFAULT_BASE_URLS[id] : ''
    );
    setDraftFolderId(id === 'yandex' ? (provider?.project ?? '') : '');
    setDraftApiKey('');
    setClearSessionKey(false);
    setSaveError(null);
    setAvailableModels([]);
  };

  const handleFetchModels = async () => {
    setLoadingModels(true);
    setSaveError(null);
    try {
      const res = await listProviderModels({
        provider: draftProvider,
        model: draftModel.trim() || null,
        api_key: draftApiKey.trim() || null,
        base_url: draftBaseUrl.trim() || null,
        folder_id: draftFolderId.trim() || null,
      });
      setAvailableModels(res.models);
      if (res.models.length === 0) {
        setSaveError('Список моделей пуст или эндпоинт не возвращает модели.');
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Не удалось загрузить модели');
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSubmitProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      const switched = provider ? draftProvider !== provider.provider : true;
      const payload: ProviderUpdatePayload = {
        provider: draftProvider,
        model: draftModel.trim() || null,
      };

      if (switched) {
        payload.api_key = draftApiKey.trim();
        payload.base_url = draftBaseUrl.trim();
        payload.folder_id = draftFolderId.trim();
      } else {
        if (clearSessionKey) {
          payload.api_key = '';
        } else if (draftApiKey.trim()) {
          payload.api_key = draftApiKey.trim();
        }
        if (draftProvider === 'custom' || draftProvider === 'ollama' || draftProvider === 'cloudru' || draftBaseUrl.trim()) {
          payload.base_url = draftBaseUrl.trim();
        }
        if (draftProvider === 'yandex') {
          payload.folder_id = draftFolderId.trim();
        }
      }

      await onUpdateProvider(payload);
      setPopoverOpen(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Не удалось обновить провайдер');
    } finally {
      setSaving(false);
    }
  };

  const presets = provider?.presets ?? [
    { id: 'gemini' as ProviderName, label: 'Google Gemini', default_model: 'gemini-2.5-flash' },
    { id: 'yandex' as ProviderName, label: 'Yandex AI Studio', default_model: 'yandexgpt-5.1' },
    { id: 'cloudru' as ProviderName, label: 'Cloud.ru (GigaChat)', default_model: 'GigaChat/GigaChat-4-708B-A41' },
    { id: 'ollama' as ProviderName, label: 'Ollama (Local)', default_model: 'qwen2.5:14b' },
    { id: 'custom' as ProviderName, label: 'Custom OpenAI-Compatible', default_model: 'gpt-4o-mini' },
  ];

  const shortModel = provider?.model
    ? provider.model.replace(/^gpt:\/\/[^/]+\//, '')
    : 'loading...';

  return (
    <header className="min-h-12 shrink-0 border-b border-slate-800/90 bg-[#0f131c]/95 backdrop-blur px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 z-30">
      {/* Left: Brand Badge + Provider Pill */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500/25 via-violet-500/20 to-cyan-500/25 border border-indigo-400/30 flex items-center justify-center shadow-inner">
            <BrainCircuit className="w-4 h-4 text-indigo-300" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="font-semibold text-sm tracking-tight text-slate-100">
              Synapse Vault
            </span>
            <span className="hidden xl:inline text-slate-600 text-xs">·</span>
            <span className="hidden xl:inline text-[11px] font-medium px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-300 border border-violet-500/25">
              Obsidian 2.0
            </span>
          </div>
        </div>

        {/* Clickable Provider Pill */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={() => setPopoverOpen((prev) => !prev)}
            title={provider?.missing_hint || 'Настройки LLM провайдера'}
            className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-slate-900/90 hover:bg-slate-800/90 border border-slate-700/70 hover:border-slate-600 transition text-xs cursor-pointer max-w-[300px]"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                provider?.configured
                  ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                  : 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]'
              }`}
            />
            <Cpu className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="font-medium text-slate-200 truncate">
              {provider?.label ?? 'Провайдер'}
            </span>
            <span className="text-slate-500 font-mono text-[11px] truncate hidden sm:inline">
              {shortModel}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>

          {popoverOpen && (
            <div className="absolute left-0 top-full mt-2 w-[390px] max-w-[calc(100vw-2rem)] rounded-xl bg-[#131824] border border-slate-700/80 shadow-2xl p-4 z-50">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">LLM Провайдер</h3>
                  <p className="text-[11px] text-slate-400">
                    Живое переключение без перезапуска и сброса RAG-индекса
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPopoverOpen(false)}
                  className="p-1 rounded-md text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSubmitProvider} className="space-y-3">
                {/* Provider Tabs */}
                <div className="grid grid-cols-2 gap-1.5">
                  {presets.map((p, idx) => {
                    const active = draftProvider === p.id;
                    const spanFull = idx === presets.length - 1 && presets.length % 2 === 1;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectPreset(p.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium text-left border transition cursor-pointer flex items-center justify-between ${
                          spanFull ? 'col-span-2' : ''
                        } ${
                          active
                            ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200'
                            : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <span className="truncate">{p.label}</span>
                        {active && <Check className="w-3.5 h-3.5 text-indigo-300 shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {/* Model */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-medium text-slate-400">
                      Модель
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleFetchModels()}
                      disabled={loadingModels}
                      className="inline-flex items-center gap-1 text-[10px] text-indigo-300 hover:text-indigo-200 disabled:opacity-50 cursor-pointer"
                    >
                      {loadingModels && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                      <span>Список моделей</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    value={draftModel}
                    onChange={(e) => setDraftModel(e.target.value)}
                    placeholder={presets.find((p) => p.id === draftProvider)?.default_model || 'model'}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  {availableModels.length > 0 && (
                    <select
                      value={availableModels.includes(draftModel) ? draftModel : ''}
                      onChange={(e) => {
                        if (e.target.value) setDraftModel(e.target.value);
                      }}
                      className="mt-1.5 w-full px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-indigo-500/40 text-xs text-slate-100 font-mono focus:outline-none cursor-pointer"
                    >
                      <option value="">Выберите из доступных ({availableModels.length})...</option>
                      {availableModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Yandex Folder ID */}
                {draftProvider === 'yandex' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Yandex Folder ID <span className="text-slate-500">(b1g...)</span>
                    </label>
                    <input
                      type="text"
                      value={draftFolderId}
                      onChange={(e) => setDraftFolderId(e.target.value)}
                      placeholder="Из .env (YANDEX_FOLDER_ID) или введите вручную"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
                    />
                  </div>
                )}

                {/* Base URL (Custom / Ollama / Cloud.ru) */}
                {(draftProvider === 'custom' || draftProvider === 'ollama' || draftProvider === 'cloudru') && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Base URL (OpenAI-совместимый)
                    </label>
                    <input
                      type="text"
                      value={draftBaseUrl}
                      onChange={(e) => setDraftBaseUrl(e.target.value)}
                      placeholder={
                        draftProvider === 'ollama'
                          ? 'http://localhost:11434/v1'
                          : draftProvider === 'cloudru'
                            ? 'https://foundation-models.api.cloud.ru/v1'
                            : 'https://api.example.com/v1'
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
                    />
                  </div>
                )}

                {/* Temporary Session API Key */}
                {draftProvider !== 'ollama' && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-medium text-slate-400">
                        Временный Session API Key{' '}
                        <span className="text-slate-500">(необяз., иначе из .env)</span>
                      </label>
                      {provider?.provider === draftProvider && provider.masked_key && (
                        <button
                          type="button"
                          onClick={() => {
                            setClearSessionKey((v) => !v);
                            setDraftApiKey('');
                          }}
                          className="text-[10px] text-slate-400 hover:text-amber-300 underline cursor-pointer"
                        >
                          {clearSessionKey ? 'Отменить сброс' : `Ключ: ${provider.masked_key}`}
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showKey ? 'text' : 'password'}
                        value={draftApiKey}
                        onChange={(e) => {
                          setDraftApiKey(e.target.value);
                          setClearSessionKey(false);
                        }}
                        placeholder={
                          clearSessionKey
                            ? 'Сессионный ключ будет сброшен (возврат к .env)'
                            : provider?.provider === draftProvider && provider.masked_key
                              ? `Активен (${provider.masked_key}) — введите новый для замены`
                              : 'Оставьте пустым для использования .env'
                        }
                        className="w-full pl-2.5 pr-8 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((s) => !s)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                        tabIndex={-1}
                      >
                        {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                )}

                {/* Status hint */}
                {provider && provider.provider === draftProvider && !provider.configured && (
                  <div className="text-[11px] rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 px-2.5 py-2">
                    {provider.missing_hint}
                  </div>
                )}

                {saveError && (
                  <div className="text-[11px] rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 px-2.5 py-1.5">
                    {saveError}
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPopoverOpen(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
                  >
                    Отмена
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer transition"
                  >
                    {saving ? 'Применяю...' : 'Применить'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Right: RAG Stats Pill + Action Buttons */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <div className="hidden lg:flex items-center gap-2 px-2.5 py-1 rounded-full bg-slate-900/80 border border-slate-800 text-[11px] text-slate-300">
          <Database className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span>
            <strong className="text-slate-100 font-semibold">
              {ragStats?.notes_count ?? '—'}
            </strong>{' '}
            заметок /{' '}
            <strong className="text-slate-100 font-semibold">
              {ragStats?.chunks_count ?? '—'}
            </strong>{' '}
            чанков
          </span>
          {ragStats?.embedding_backend && (
            <span className="hidden xl:inline px-1.5 py-0.2 rounded bg-slate-800 text-slate-400 font-mono text-[10px]">
              {ragStats.embedding_backend}
            </span>
          )}
          <button
            type="button"
            onClick={() => void onReindex()}
            disabled={reindexing}
            title="Переиндексировать локальный Vault (RAG)"
            className="ml-0.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/70 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${reindexing ? 'animate-spin text-cyan-400' : ''}`} />
            <span className="hidden xl:inline">Переиндексировать</span>
          </button>
        </div>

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
