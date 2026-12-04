import { Check, Sparkles } from 'lucide-react';
import {
  ACCENT_PRESETS,
  MONO_FONT_PRESETS,
  RADIUS_PRESETS,
  READING_WIDTH_PRESETS,
  TEXT_SCALE_PRESETS,
  THEME_PRESETS,
  UI_FONT_PRESETS,
  type AppearanceSettings,
} from '../../hooks/useAppearance';

interface AppearanceTabProps {
  appearance: AppearanceSettings;
  onUpdate: (patch: Partial<AppearanceSettings>) => void;
}

export function AppearanceTab({ appearance, onUpdate }: AppearanceTabProps) {
  return (
    <div className="space-y-5">
      {/* 1. Theme Palette */}
      <section className="space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Тема интерфейса
        </div>
        <div className="grid grid-cols-2 gap-2">
          {THEME_PRESETS.map((theme) => {
            const active = appearance.theme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => onUpdate({ theme: theme.id })}
                className={`p-2.5 rounded-xl border text-left transition cursor-pointer relative ${
                  active
                    ? 'bg-indigo-500/15 border-indigo-400/60 shadow-sm'
                    : 'bg-ui-input border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="inline-flex items-center rounded-md overflow-hidden border border-slate-700/70 h-4 w-12">
                    <span className="flex-1 h-full" style={{ backgroundColor: theme.swatches[0] }} />
                    <span className="flex-1 h-full" style={{ backgroundColor: theme.swatches[1] }} />
                    <span className="flex-1 h-full" style={{ backgroundColor: theme.swatches[2] }} />
                  </div>
                  {active && <Check className="w-3.5 h-3.5 text-indigo-300 shrink-0" />}
                </div>
                <div className="text-xs font-semibold text-slate-100 truncate">
                  {theme.label}
                </div>
                <div className="text-[10px] text-slate-400 truncate mt-0.5">
                  {theme.description}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Accent Color */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Акцентный цвет
          </span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-ui-input border border-slate-800 text-slate-300">
            {appearance.accentHex}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {ACCENT_PRESETS.map((preset) => {
            const active = appearance.accentHex.toLowerCase() === preset.hex.toLowerCase();
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onUpdate({ accentHex: preset.hex })}
                title={preset.label}
                aria-label={`Акцент: ${preset.label}`}
                className={`w-7 h-7 rounded-full flex items-center justify-center transition cursor-pointer ${
                  active ? 'ring-2 ring-offset-2 ring-slate-200 scale-105' : 'hover:scale-105 opacity-90 hover:opacity-100'
                }`}
                style={{ backgroundColor: preset.hex }}
              >
                {active && <Check className="w-3.5 h-3.5 text-white drop-shadow" />}
              </button>
            );
          })}

          <label
            title="Выбрать произвольный цвет"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-ui-input border border-slate-700/80 hover:border-slate-600 text-[11px] text-slate-300 cursor-pointer transition"
          >
            <input
              type="color"
              value={appearance.accentHex}
              onChange={(e) => onUpdate({ accentHex: e.target.value })}
              className="w-4 h-4 rounded-full bg-transparent border-0 p-0 cursor-pointer"
            />
            <span>Свой</span>
          </label>
        </div>
      </section>

      {/* 3. UI & Reading Font */}
      <section className="space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Шрифт интерфейса и заметок
        </div>
        <div className="space-y-1.5">
          {UI_FONT_PRESETS.map((font) => {
            const active = appearance.uiFont === font.id;
            return (
              <button
                key={font.id}
                type="button"
                onClick={() => onUpdate({ uiFont: font.id })}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl border text-left transition cursor-pointer ${
                  active
                    ? 'bg-indigo-500/15 border-indigo-400/60'
                    : 'bg-ui-input border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    style={{ fontFamily: font.stack }}
                    className="w-8 h-8 rounded-lg bg-slate-800/70 border border-slate-700/60 flex items-center justify-center text-sm font-semibold text-slate-100 shrink-0"
                  >
                    Аа
                  </span>
                  <div className="min-w-0">
                    <div
                      style={{ fontFamily: font.stack }}
                      className="text-xs font-semibold text-slate-100 truncate"
                    >
                      {font.label}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">{font.subtitle}</div>
                  </div>
                </div>
                {active && <Check className="w-4 h-4 text-indigo-300 shrink-0" />}
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Editor / Code Monospace Font */}
      <section className="space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Шрифт редактора и кода
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {MONO_FONT_PRESETS.map((mf) => {
            const active = appearance.monoFont === mf.id;
            return (
              <button
                key={mf.id}
                type="button"
                onClick={() => onUpdate({ monoFont: mf.id })}
                style={{ fontFamily: mf.stack }}
                className={`px-2 py-2 rounded-lg border text-[11px] font-medium truncate transition cursor-pointer ${
                  active
                    ? 'bg-indigo-500/20 border-indigo-400/60 text-indigo-100'
                    : 'bg-ui-input border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                {mf.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 5. Text Scale */}
      <section className="space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Размер текста
        </div>
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-ui-input border border-slate-800">
          {TEXT_SCALE_PRESETS.map((sc) => {
            const active = appearance.textScale === sc.id;
            return (
              <button
                key={sc.id}
                type="button"
                onClick={() => onUpdate({ textScale: sc.id })}
                className={`py-1.5 px-1 rounded-lg text-[11px] font-medium transition cursor-pointer truncate ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sc.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 6. Reading Width */}
      <section className="space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Ширина колонки чтения
        </div>
        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-ui-input border border-slate-800">
          {READING_WIDTH_PRESETS.map((rw) => {
            const active = appearance.readingWidth === rw.id;
            return (
              <button
                key={rw.id}
                type="button"
                onClick={() => onUpdate({ readingWidth: rw.id })}
                className={`py-1.5 px-1 rounded-lg text-[11px] font-medium transition cursor-pointer truncate ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {rw.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 7. Corner Radius */}
      <section className="space-y-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Скругление углов
        </div>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-ui-input border border-slate-800">
          {RADIUS_PRESETS.map((rad) => {
            const active = appearance.radius === rad.id;
            return (
              <button
                key={rad.id}
                type="button"
                onClick={() => onUpdate({ radius: rad.id })}
                className={`py-1.5 px-2 rounded-lg text-[11px] font-medium transition cursor-pointer truncate ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {rad.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Live Mini Sample */}
      <div className="rounded-xl bg-ui-panel border border-slate-800 p-3 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-indigo-300">
          <Sparkles className="w-3.5 h-3.5" />
          <span>Пример оформления</span>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          Заметка связана с <span className="wikilink-pill wikilink-pill-resolved">History of Money</span>{' '}
          и кодом <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-ui-input border border-slate-800">batch_update_tags</code>.
        </p>
      </div>
    </div>
  );
}
