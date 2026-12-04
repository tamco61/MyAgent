import { useEffect } from 'react';
import {
  Cpu,
  Palette,
  RotateCcw,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import type { AppearanceSettings } from '../../hooks/useAppearance';
import type { ModelLibrary } from '../../hooks/useModelLibrary';
import type {
  ProviderName,
  ProviderStatus,
  ProviderUpdatePayload,
  SettingsTab,
  SkillDef,
} from '../../types';
import { AgentsTab } from './AgentsTab';
import { AppearanceTab } from './AppearanceTab';
import { ModelsTab } from './ModelsTab';

interface SettingsModalProps {
  open: boolean;
  activeTab: SettingsTab;
  initialModelProvider?: ProviderName | null;
  disableEscape?: boolean;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;

  // Appearance tab
  appearance: AppearanceSettings;
  onUpdateAppearance: (patch: Partial<AppearanceSettings>) => void;
  onResetAppearance: () => void;

  // Agents tab
  allSkills: SkillDef[];
  pinnedSkills: string[];
  onTogglePinSkill: (skillId: string) => void;
  onCreateRole: () => void;
  onEditRole: (role: SkillDef) => void;
  onDeleteRole: (roleId: string) => Promise<void>;

  // Models tab
  provider: ProviderStatus | null;
  savedModels: ModelLibrary;
  onUpdateProvider: (payload: ProviderUpdatePayload) => Promise<void>;
  onAddSavedModel: (provider: ProviderName, model: string) => void;
  onRemoveSavedModel: (provider: ProviderName, model: string) => void;
}

export function SettingsModal({
  open,
  activeTab,
  initialModelProvider,
  disableEscape = false,
  onTabChange,
  onClose,
  appearance,
  onUpdateAppearance,
  onResetAppearance,
  allSkills,
  pinnedSkills,
  onTogglePinSkill,
  onCreateRole,
  onEditRole,
  onDeleteRole,
  provider,
  savedModels,
  onUpdateProvider,
  onAddSavedModel,
  onRemoveSavedModel,
}: SettingsModalProps) {
  useEffect(() => {
    if (!open || disableEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, disableEscape, onClose]);

  if (!open) return null;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]"
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Настройки"
        className="w-full max-w-[540px] h-full bg-ui-elevated border-l border-slate-700/80 shadow-2xl flex flex-col"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center">
              <Settings className="w-4 h-4 text-indigo-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Настройки</h2>
              <p className="text-[11px] text-slate-400">
                Внешний вид, агенты и провайдеры моделей
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть настройки"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 py-2 border-b border-slate-800 bg-ui-header shrink-0">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-ui-input border border-slate-800">
            <button
              type="button"
              onClick={() => onTabChange('appearance')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                activeTab === 'appearance'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Palette className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Внешний вид</span>
            </button>

            <button
              type="button"
              onClick={() => onTabChange('agents')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                activeTab === 'agents'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Агенты</span>
              <span
                className={`text-[10px] px-1.5 rounded-full tabular-nums ${
                  activeTab === 'agents'
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                {allSkills.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onTabChange('models')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition cursor-pointer ${
                activeTab === 'models'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Модели</span>
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  provider?.configured ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {activeTab === 'appearance' && (
            <AppearanceTab appearance={appearance} onUpdate={onUpdateAppearance} />
          )}

          {activeTab === 'agents' && (
            <AgentsTab
              allSkills={allSkills}
              pinnedSkills={pinnedSkills}
              onTogglePinSkill={onTogglePinSkill}
              onCreateRole={onCreateRole}
              onEditRole={onEditRole}
              onDeleteRole={onDeleteRole}
            />
          )}

          {activeTab === 'models' && (
            <ModelsTab
              provider={provider}
              initialProvider={initialModelProvider}
              savedModels={savedModels}
              onUpdateProvider={onUpdateProvider}
              onAddSavedModel={onAddSavedModel}
              onRemoveSavedModel={onRemoveSavedModel}
            />
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-800 bg-ui-header flex items-center justify-between gap-2 shrink-0">
          <div>
            {activeTab === 'appearance' && (
              <button
                type="button"
                onClick={onResetAppearance}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-slate-300 hover:text-slate-100 hover:bg-slate-800/70 transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Сбросить</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white transition cursor-pointer shadow-sm"
          >
            Готово
          </button>
        </div>
      </aside>
    </div>
  );
}
