import { useCallback, useState } from 'react';
import type { ProviderName } from '../types';

const STORAGE_KEY = 'synapse.modelLibrary.v1';

export type ModelLibrary = Record<ProviderName, string[]>;

const EMPTY_LIBRARY: ModelLibrary = {
  gemini: [],
  yandex: [],
  cloudru: [],
  ollama: [],
  custom: [],
};

const PROVIDER_KEYS: ProviderName[] = ['gemini', 'yandex', 'cloudru', 'ollama', 'custom'];

/** Strip Yandex Cloud folder prefix (`gpt://<folder_id>/`) when comparing or saving model names. */
export function stripYandexPrefix(model: string): string {
  return model.replace(/^gpt:\/\/[^/]+\//, '');
}

function normalizeModelForProvider(provider: ProviderName, rawModel: string): string {
  const trimmed = rawModel.trim();
  if (!trimmed) return '';
  return provider === 'yandex' ? stripYandexPrefix(trimmed) : trimmed;
}

function loadModelLibrary(): ModelLibrary {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY_LIBRARY };
    const parsed = JSON.parse(raw) as Partial<Record<ProviderName, unknown>>;
    const next: ModelLibrary = {
      gemini: [],
      yandex: [],
      cloudru: [],
      ollama: [],
      custom: [],
    };
    for (const key of PROVIDER_KEYS) {
      const list = parsed[key];
      if (Array.isArray(list)) {
        const seen = new Set<string>();
        const cleaned: string[] = [];
        for (const item of list) {
          if (typeof item !== 'string') continue;
          const normalized = normalizeModelForProvider(key, item);
          if (!normalized || seen.has(normalized)) continue;
          seen.add(normalized);
          cleaned.push(normalized);
        }
        next[key] = cleaned;
      }
    }
    return next;
  } catch {
    return { ...EMPTY_LIBRARY };
  }
}

function persistModelLibrary(library: ModelLibrary): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(library));
  } catch {
    // Ignore storage quota errors
  }
}

/** Build deduplicated model list for a provider (active model, default preset, plus saved custom models). */
export function buildProviderModelList(
  providerId: ProviderName,
  opts: {
    defaultModel?: string;
    activeModel?: string | null;
    savedModels: string[];
  }
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const push = (raw?: string | null) => {
    if (!raw) return;
    const norm = normalizeModelForProvider(providerId, raw);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    result.push(norm);
  };

  push(opts.activeModel);
  push(opts.defaultModel);
  for (const m of opts.savedModels) {
    push(m);
  }

  return result;
}

export function useModelLibrary() {
  const [savedModels, setSavedModels] = useState<ModelLibrary>(() => loadModelLibrary());

  const addModel = useCallback((provider: ProviderName, rawModel: string) => {
    const clean = normalizeModelForProvider(provider, rawModel);
    if (!clean) return;
    setSavedModels((prev) => {
      const current = prev[provider] ?? [];
      if (current.includes(clean)) return prev;
      const next: ModelLibrary = {
        ...prev,
        [provider]: [...current, clean],
      };
      persistModelLibrary(next);
      return next;
    });
  }, []);

  const removeModel = useCallback((provider: ProviderName, model: string) => {
    const clean = normalizeModelForProvider(provider, model);
    setSavedModels((prev) => {
      const current = prev[provider] ?? [];
      const filtered = current.filter((item) => item !== clean && item !== model);
      if (filtered.length === current.length) return prev;
      const next: ModelLibrary = {
        ...prev,
        [provider]: filtered,
      };
      persistModelLibrary(next);
      return next;
    });
  }, []);

  return { savedModels, addModel, removeModel };
}
