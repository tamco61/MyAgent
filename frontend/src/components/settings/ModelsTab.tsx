import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { listProviderModels } from '../../api';
import {
  buildProviderModelList,
  stripYandexPrefix,
  type ModelLibrary,
} from '../../hooks/useModelLibrary';
import type {
  ProviderName,
  ProviderPreset,
  ProviderStatus,
  ProviderUpdatePayload,
} from '../../types';

interface ModelsTabProps {
  provider: ProviderStatus | null;
  initialProvider?: ProviderName | null;
  savedModels: ModelLibrary;
  onUpdateProvider: (payload: ProviderUpdatePayload) => Promise<void>;
  onAddSavedModel: (provider: ProviderName, model: string) => void;
  onRemoveSavedModel: (provider: ProviderName, model: string) => void;
}

const DEFAULT_BASE_URLS: Record<ProviderName, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  yandex: 'https://ai.api.cloud.yandex.net/v1',
  cloudru: 'https://foundation-models.api.cloud.ru/v1',
  ollama: 'http://localhost:11434/v1',
  custom: '',
};

const FALLBACK_PRESETS: ProviderPreset[] = [
  { id: 'gemini', label: 'Google Gemini', default_model: 'gemini-2.5-flash' },
  { id: 'yandex', label: 'Yandex AI Studio', default_model: 'yandexgpt-5.1' },
  {
    id: 'cloudru',
    label: 'Cloud.ru (GigaChat)',
    default_model: 'GigaChat/GigaChat-4-708B-A41',
  },
  { id: 'ollama', label: 'Ollama (Local)', default_model: 'qwen2.5:14b' },
  { id: 'custom', label: 'Custom OpenAI-Compatible', default_model: 'gpt-4o-mini' },
];

export function ModelsTab({
  provider,
  initialProvider,
  savedModels,
  onUpdateProvider,
  onAddSavedModel,
  onRemoveSavedModel,
}: ModelsTabProps) {
  const presets = provider?.presets ?? FALLBACK_PRESETS;

  const [draftProvider, setDraftProvider] = useState<ProviderName>(
    initialProvider ?? provider?.provider ?? 'gemini'
  );
  const [draftModel, setDraftModel] = useState('');
  const [draftBaseUrl, setDraftBaseUrl] = useState('');
  const [draftFolderId, setDraftFolderId] = useState('');
  const [draftApiKey, setDraftApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [clearSessionKey, setClearSessionKey] = useState(false);

  const [saving, setSaving] = useState(false);
  const [switchingModel, setSwitchingModel] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [manualModelInput, setManualModelInput] = useState('');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetchedFilter, setFetchedFilter] = useState('');
  const [loadingModels, setLoadingModels] = useState(false);
  const fetchReqRef = useRef(0);

  const syncFormForProvider = (targetId: ProviderName, status: ProviderStatus | null) => {
    setDraftProvider(targetId);
    const presetMeta = status?.presets.find((p) => p.id === targetId);
    const isActive = status?.provider === targetId;

    if (isActive && status) {
      setDraftModel(
        targetId === 'yandex' ? stripYandexPrefix(status.model) : status.model
      );
      setDraftBaseUrl(
        targetId === 'custom' || targetId === 'ollama' || targetId === 'cloudru'
          ? status.base_url
          : ''
      );
      setDraftFolderId(status.project ?? '');
    } else {
      setDraftModel(presetMeta?.default_model ?? '');
      setDraftBaseUrl(
        presetMeta?.base_url ??
          (targetId === 'ollama' || targetId === 'cloudru' ? DEFAULT_BASE_URLS[targetId] : '')
      );
      setDraftFolderId(targetId === 'yandex' ? (presetMeta?.project ?? '') : '');
    }
    setDraftApiKey('');
    setClearSessionKey(false);
    setSaveError(null);
    setSaveSuccess(null);
    setFetchedModels([]);
    setFetchedFilter('');
  };

  useEffect(() => {
    const startProvider = initialProvider ?? provider?.provider ?? 'gemini';
    syncFormForProvider(startProvider, provider);
    // Sync when modal opens on a requested provider or initial status arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialProvider]);

  useEffect(() => {
    if (!provider) return;
    if (!draftModel) {
      syncFormForProvider(draftProvider, provider);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider?.provider]);

  const selectedPreset = presets.find((p) => p.id === draftProvider);
  const isPresetConfigured =
    selectedPreset?.configured ??
    (provider?.provider === draftProvider ? provider.configured : false);
  const presetMaskedKey =
    selectedPreset?.masked_key ??
    (provider?.provider === draftProvider ? provider.masked_key : '');
  const presetMissingHint =
    selectedPreset?.missing_hint ??
    (provider?.provider === draftProvider ? provider.missing_hint : '');

  const currentLibraryModels = useMemo(() => {
    const activeForDraft =
      provider?.provider === draftProvider ? provider.model : null;
    return buildProviderModelList(draftProvider, {
      defaultModel: selectedPreset?.default_model,
      activeModel: activeForDraft,
      savedModels: savedModels[draftProvider] ?? [],
    });
  }, [draftProvider, provider, savedModels, selectedPreset?.default_model]);

  const filteredFetchedModels = useMemo(() => {
    const q = fetchedFilter.trim().toLowerCase();
    if (!q) return fetchedModels;
    return fetchedModels.filter((m) => m.toLowerCase().includes(q));
  }, [fetchedModels, fetchedFilter]);

  const handleFetchModels = async () => {
    const reqId = ++fetchReqRef.current;
    const requestedProvider = draftProvider;
    setLoadingModels(true);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const res = await listProviderModels({
        provider: requestedProvider,
        model: draftModel.trim() || null,
        api_key: draftApiKey.trim() || null,
        base_url: draftBaseUrl.trim() || null,
        folder_id: draftFolderId.trim() || null,
      });
      if (fetchReqRef.current !== reqId) return;
      setFetchedModels(res.models);
      setFetchedFilter('');
      if (res.models.length === 0) {
        setSaveError('Список моделей пуст или эндпоинт не возвращает модели.');
      }
    } catch (err) {
      if (fetchReqRef.current !== reqId) return;
      setSaveError(err instanceof Error ? err.message : 'Не удалось загрузить модели');
    } finally {
      if (fetchReqRef.current === reqId) {
        setLoadingModels(false);
      }
    }
  };

  const handleSubmitProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      const switched = provider ? draftProvider !== provider.provider : true;
      const cleanModel = draftModel.trim();
      const payload: ProviderUpdatePayload = {
        provider: draftProvider,
        model: cleanModel || null,
      };

      if (clearSessionKey) {
        payload.api_key = '';
      } else if (draftApiKey.trim()) {
        payload.api_key = draftApiKey.trim();
      } else if (switched && draftProvider === 'custom') {
        payload.base_url = draftBaseUrl.trim();
      }

      if (
        draftProvider === 'custom' ||
        draftProvider === 'ollama' ||
        draftProvider === 'cloudru' ||
        draftBaseUrl.trim()
      ) {
        payload.base_url = draftBaseUrl.trim();
      }
      if (draftProvider === 'yandex') {
        payload.folder_id = draftFolderId.trim();
      }

      await onUpdateProvider(payload);
      if (cleanModel && cleanModel !== selectedPreset?.default_model) {
        onAddSavedModel(draftProvider, cleanModel);
      }
      setDraftApiKey('');
      setClearSessionKey(false);
      setSaveSuccess('Настройки провайдера применены');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Не удалось обновить провайдер');
    } finally {
      setSaving(false);
    }
  };

  const handleAddManualModel = () => {
    const clean = manualModelInput.trim();
    if (!clean) return;
    onAddSavedModel(draftProvider, clean);
    setManualModelInput('');
  };

  const handleQuickActivateModel = async (model: string) => {
    setSwitchingModel(model);
    setSaveError(null);
    setSaveSuccess(null);
    try {
      await onUpdateProvider({ provider: draftProvider, model });
      setDraftModel(model);
      setSaveSuccess(`Активирована модель ${model}`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Не удалось переключить модель');
    } finally {
      setSwitchingModel(null);
    }
  };

  const activeNormalized = provider?.model
    ? provider.provider === 'yandex'
      ? stripYandexPrefix(provider.model)
      : provider.model
    : '';

  return (
    <div className="space-y-5">
      {/* 1. Provider Presets */}
      <section className="space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Провайдеры LLM
        </div>
        <div className="grid grid-cols-2 gap-2">
          {presets.map((p, idx) => {
            const selected = draftProvider === p.id;
            const isActiveProvider = provider?.provider === p.id;
            const configured = p.configured ?? (isActiveProvider && provider?.configured);
            const spanFull = idx === presets.length - 1 && presets.length % 2 === 1;

            return (
              <button
                key={p.id}
                type="button"
                onClick={() => syncFormForProvider(p.id, provider)}
                className={`px-3 py-2 rounded-xl border text-left transition cursor-pointer flex items-center justify-between gap-2 ${
                  spanFull ? 'col-span-2' : ''
                } ${
                  selected
                    ? 'bg-indigo-500/18 border-indigo-400/60 text-slate-100'
                    : 'bg-ui-input border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    title={configured ? 'Настроен' : 'Требуется настройка'}
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      configured ? 'bg-emerald-400' : 'bg-amber-400/80'
                    }`}
                  />
                  <span className="text-xs font-medium truncate">{p.label}</span>
                </div>
                {isActiveProvider && (
                  <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-[9px] font-semibold uppercase tracking-wide text-indigo-200 shrink-0">
                    Активен
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Connection Form */}
      <form
        onSubmit={handleSubmitProvider}
        className="rounded-xl bg-ui-input border border-slate-800 p-3.5 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-100">
            Подключение: {selectedPreset?.label ?? draftProvider}
          </span>
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded border ${
              isPresetConfigured
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
            }`}
          >
            {isPresetConfigured ? 'Готов к работе' : 'Не настроен'}
          </span>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1">
            Модель по умолчанию при активации
          </label>
          <input
            type="text"
            value={draftModel}
            onChange={(e) => setDraftModel(e.target.value)}
            placeholder={selectedPreset?.default_model || 'model'}
            className="w-full px-2.5 py-1.5 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
          />
        </div>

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
              className="w-full px-2.5 py-1.5 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
            />
          </div>
        )}

        {(draftProvider === 'custom' ||
          draftProvider === 'ollama' ||
          draftProvider === 'cloudru') && (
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
              className="w-full px-2.5 py-1.5 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
            />
          </div>
        )}

        {draftProvider !== 'ollama' && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="text-[11px] font-medium text-slate-400 truncate">
                API Key <span className="text-slate-500">(сессионный или из .env)</span>
              </label>
              {presetMaskedKey && (
                <button
                  type="button"
                  onClick={() => {
                    setClearSessionKey((v) => !v);
                    setDraftApiKey('');
                  }}
                  className="text-[10px] text-slate-400 hover:text-amber-300 underline cursor-pointer whitespace-nowrap shrink-0"
                >
                  {clearSessionKey ? 'Отменить сброс' : `Сбросить (${presetMaskedKey})`}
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
                    ? 'Ключ сессии будет сброшен (возврат к .env)'
                    : presetMaskedKey
                      ? 'Введите новый ключ для замены...'
                      : 'Оставьте пустым, чтобы взять из .env'
                }
                className="w-full pl-2.5 pr-9 py-1.5 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowKey((s) => !s)}
                aria-label={showKey ? 'Скрыть ключ' : 'Показать ключ'}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 cursor-pointer"
                tabIndex={-1}
              >
                {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        )}

        {!isPresetConfigured && presetMissingHint && (
          <div className="text-[11px] rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 px-2.5 py-2">
            {presetMissingHint}
          </div>
        )}

        {saveError && (
          <div className="text-[11px] rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 px-2.5 py-2">
            {saveError}
          </div>
        )}

        {saveSuccess && (
          <div className="text-[11px] rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 px-2.5 py-1.5 flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{saveSuccess}</span>
          </div>
        )}

        <div className="flex items-center justify-end pt-1">
          <button
            type="submit"
            disabled={saving}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white cursor-pointer transition"
          >
            {saving ? 'Применяю...' : 'Сохранить и активировать'}
          </button>
        </div>
      </form>

      {/* 3. Saved & Discovered Models for Quick Switcher */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Модели для быстрого выбора под чатом
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Сохранённые модели появляются в выпадающем списке под строкой ввода
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleFetchModels()}
            disabled={loadingModels}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-ui-input hover:bg-slate-800/80 border border-slate-700/80 text-[11px] font-medium text-indigo-300 disabled:opacity-50 cursor-pointer transition shrink-0"
          >
            {loadingModels ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Download className="w-3 h-3" />
            )}
            <span>Загрузить с сервера</span>
          </button>
        </div>

        {/* Add model manually */}
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={manualModelInput}
            onChange={(e) => setManualModelInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddManualModel();
              }
            }}
            placeholder="Добавить ID модели вручную (например: gemini-2.5-pro)"
            className="flex-1 px-2.5 py-1.5 rounded-lg bg-ui-canvas border border-slate-700/80 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 font-mono"
          />
          <button
            type="button"
            onClick={handleAddManualModel}
            disabled={!manualModelInput.trim()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 text-xs font-medium text-white cursor-pointer transition shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Добавить</span>
          </button>
        </div>

        {/* Fetched server models picker */}
        {fetchedModels.length > 0 && (
          <div className="rounded-xl bg-ui-canvas border border-indigo-500/35 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-indigo-200">
                Доступно на сервере ({fetchedModels.length})
              </span>
              {fetchedModels.length > 8 && (
                <div className="relative flex-1 max-w-[190px]">
                  <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={fetchedFilter}
                    onChange={(e) => setFetchedFilter(e.target.value)}
                    placeholder="Фильтр..."
                    className="w-full pl-6 pr-2 py-0.5 rounded-md bg-ui-input border border-slate-800 text-[11px] text-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              )}
            </div>
            <div className="max-h-40 overflow-y-auto space-y-1 pr-0.5">
              {filteredFetchedModels.map((m) => {
                const alreadyAdded = currentLibraryModels.includes(stripYandexPrefix(m));
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onAddSavedModel(draftProvider, m)}
                    disabled={alreadyAdded}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-left text-[11px] font-mono transition ${
                      alreadyAdded
                        ? 'bg-emerald-500/10 text-emerald-300 cursor-default'
                        : 'bg-ui-input hover:bg-slate-800/80 text-slate-200 cursor-pointer'
                    }`}
                  >
                    <span className="truncate">{m}</span>
                    <span className="text-[10px] font-sans shrink-0">
                      {alreadyAdded ? 'Добавлена ✓' : '+ Добавить'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Saved / Preset models list */}
        <div className="space-y-1.5">
          {currentLibraryModels.map((modelId) => {
            const isDefault = modelId === selectedPreset?.default_model;
            const isActive =
              provider?.provider === draftProvider && activeNormalized === modelId;
            const isCustomSaved = (savedModels[draftProvider] ?? []).includes(modelId);

            return (
              <div
                key={modelId}
                className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border ${
                  isActive
                    ? 'bg-indigo-500/15 border-indigo-400/50'
                    : 'bg-ui-input border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-mono text-slate-100 truncate">{modelId}</span>
                  {isDefault && (
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[9px] text-slate-400 shrink-0">
                      По умолчанию
                    </span>
                  )}
                  {isActive && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/25 text-[9px] font-medium text-indigo-200 shrink-0">
                      Активна
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {!isActive && isPresetConfigured && (
                    <button
                      type="button"
                      onClick={() => void handleQuickActivateModel(modelId)}
                      disabled={switchingModel === modelId}
                      className="px-2 py-1 rounded-lg bg-slate-800/80 hover:bg-indigo-600 text-[10px] font-medium text-slate-200 hover:text-white transition cursor-pointer disabled:opacity-50"
                    >
                      {switchingModel === modelId ? '...' : 'Выбрать'}
                    </button>
                  )}
                  {isCustomSaved && (
                    <button
                      type="button"
                      onClick={() => onRemoveSavedModel(draftProvider, modelId)}
                      title={`Удалить ${modelId} из списка`}
                      aria-label={`Удалить ${modelId}`}
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
