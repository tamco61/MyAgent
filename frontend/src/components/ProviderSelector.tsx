import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Loader2,
  Settings,
  X,
} from 'lucide-react';
import {
  buildProviderModelList,
  stripYandexPrefix,
  type ModelLibrary,
} from '../hooks/useModelLibrary';
import type {
  ProviderName,
  ProviderPreset,
  ProviderStatus,
  ProviderUpdatePayload,
} from '../types';

interface ProviderSelectorProps {
  provider: ProviderStatus | null;
  savedModels: ModelLibrary;
  onUpdateProvider: (payload: ProviderUpdatePayload) => Promise<void>;
  onOpenModelSettings: (providerId?: ProviderName) => void;
}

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

export function ProviderSelector({
  provider,
  savedModels,
  onUpdateProvider,
  onOpenModelSettings,
}: ProviderSelectorProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [switchingKey, setSwitchingKey] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    setSwitchError(null);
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

  const presets = provider?.presets ?? FALLBACK_PRESETS;
  const shortModel = provider?.model ? stripYandexPrefix(provider.model) : 'loading...';

  const triggerTitle = [
    provider ? `${provider.label} · ${shortModel}` : 'Выбор модели',
    provider?.missing_hint,
  ]
    .filter(Boolean)
    .join('\n');

  const handleSelectModel = async (providerId: ProviderName, model: string) => {
    const itemKey = `${providerId}:${model}`;
    setSwitchingKey(itemKey);
    setSwitchError(null);
    try {
      await onUpdateProvider({ provider: providerId, model });
      setPopoverOpen(false);
    } catch (err) {
      setSwitchError(err instanceof Error ? err.message : 'Не удалось переключить модель');
    } finally {
      setSwitchingKey(null);
    }
  };

  const visibleGroups = presets
    .map((p) => {
      const isActiveProvider = provider?.provider === p.id;
      const isConfigured = p.configured ?? (isActiveProvider && Boolean(provider?.configured));
      const customSaved = savedModels[p.id] ?? [];
      const models = buildProviderModelList(p.id, {
        defaultModel: p.default_model,
        activeModel: isActiveProvider ? provider?.model : null,
        savedModels: customSaved,
      });
      return {
        preset: p,
        isActiveProvider,
        isConfigured,
        customSaved,
        models,
      };
    })
    .filter(
      (g) => g.isConfigured || g.isActiveProvider || g.customSaved.length > 0
    );

  return (
    <div className="relative" ref={popoverRef}>
      <button
        type="button"
        onClick={() => setPopoverOpen((prev) => !prev)}
        title={triggerTitle}
        className={`h-7 flex items-center gap-1.5 px-2 rounded-lg border transition text-[11px] cursor-pointer max-w-[175px] xl:max-w-[215px] ${
          provider && !provider.configured
            ? 'bg-amber-500/10 hover:bg-amber-500/15 border-amber-500/40 hover:border-amber-400/60'
            : 'bg-slate-800/50 hover:bg-slate-800 border-transparent hover:border-slate-700/70'
        }`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            provider?.configured
              ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]'
              : 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.7)]'
          }`}
        />
        <Cpu className="w-3 h-3 text-slate-400 shrink-0" />
        <span className="text-slate-200 font-mono truncate">{shortModel}</span>
        {popoverOpen ? (
          <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
        ) : (
          <ChevronUp className="w-3 h-3 text-slate-400 shrink-0" />
        )}
      </button>

      {popoverOpen && (
        <div className="absolute left-0 bottom-full mb-2 w-[290px] sm:w-[320px] max-w-[calc(100vw-2rem)] rounded-xl bg-ui-elevated border border-slate-700/80 shadow-2xl p-3 z-50 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-100">Выбор модели</span>
            <button
              type="button"
              onClick={() => setPopoverOpen(false)}
              aria-label="Закрыть выбор модели"
              className="p-1 rounded-md text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="max-h-[300px] overflow-y-auto space-y-2.5 pr-0.5">
            {visibleGroups.length === 0 ? (
              <div className="rounded-lg bg-ui-input border border-slate-800 p-3 text-[11px] text-slate-400">
                Нет настроенных провайдеров. Откройте настройки моделей, чтобы добавить ключ и модели.
              </div>
            ) : (
              visibleGroups.map((group) => (
                <div key={group.preset.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          group.isConfigured ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate">
                        {group.preset.label}
                      </span>
                    </div>

                    {!group.isConfigured && (
                      <button
                        type="button"
                        onClick={() => {
                          setPopoverOpen(false);
                          onOpenModelSettings(group.preset.id);
                        }}
                        className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[9px] font-medium text-amber-200 cursor-pointer transition shrink-0"
                      >
                        Нужен ключ
                      </button>
                    )}
                  </div>

                  <div className="space-y-0.5">
                    {group.models.map((modelId) => {
                      const isCurrent =
                        group.isActiveProvider && shortModel === stripYandexPrefix(modelId);
                      const isLoading = switchingKey === `${group.preset.id}:${modelId}`;

                      return (
                        <button
                          key={modelId}
                          type="button"
                          disabled={!group.isConfigured || switchingKey !== null}
                          onClick={() => void handleSelectModel(group.preset.id, modelId)}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left text-[11px] font-mono transition ${
                            isCurrent
                              ? 'bg-indigo-500/20 border border-indigo-400/50 text-indigo-100'
                              : group.isConfigured
                                ? 'bg-ui-input/70 hover:bg-slate-800/80 border border-transparent text-slate-200 cursor-pointer'
                                : 'bg-ui-input/40 border border-transparent text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          <span className="truncate">{modelId}</span>
                          {isLoading ? (
                            <Loader2 className="w-3.5 h-3.5 text-indigo-300 animate-spin shrink-0" />
                          ) : isCurrent ? (
                            <Check className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          {switchError && (
            <div className="text-[11px] rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 px-2.5 py-1.5">
              {switchError}
            </div>
          )}

          <div className="pt-2 border-t border-slate-800/80">
            <button
              type="button"
              onClick={() => {
                setPopoverOpen(false);
                onOpenModelSettings();
              }}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-ui-input hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 text-[11px] font-medium text-slate-300 hover:text-slate-100 cursor-pointer transition"
            >
              <Settings className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
              <span>Настроить модели и провайдеры</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
