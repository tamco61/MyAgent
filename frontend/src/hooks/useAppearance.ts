import { useCallback, useEffect, useState } from 'react';

export type ThemeId = 'midnight' | 'carbon' | 'nordic' | 'rose-dusk' | 'forest' | 'paper';
export type UiFontId = 'inter' | 'manrope' | 'ibm-plex' | 'literata' | 'mono';
export type MonoFontId = 'jetbrains' | 'ibm-mono' | 'system';
export type TextScaleId = 'compact' | 'default' | 'large' | 'xlarge';
export type ReadingWidthId = 'narrow' | 'default' | 'wide' | 'full';
export type RadiusId = 'sharp' | 'default' | 'soft';

export interface AppearanceSettings {
  theme: ThemeId;
  accentHex: string;
  uiFont: UiFontId;
  monoFont: MonoFontId;
  textScale: TextScaleId;
  readingWidth: ReadingWidthId;
  radius: RadiusId;
}

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'midnight',
  accentHex: '#6366f1',
  uiFont: 'inter',
  monoFont: 'jetbrains',
  textScale: 'default',
  readingWidth: 'default',
  radius: 'default',
};

const LS_APPEARANCE_KEY = 'synapse.appearance.v1';

export interface ThemePreset {
  id: ThemeId;
  label: string;
  description: string;
  isLight: boolean;
  swatches: [string, string, string];
  canvas: string;
  rail: string;
  panel: string;
  header: string;
  input: string;
  elevated: string;
  tooltip: string;
  graphCenter: string;
  graphEdge: string;
  graphGrid: string;
  graphLabel: string;
  graphLabelActive: string;
  graphHalo: string;
  graphNodeStroke: string;
  graphLink: string;
  graphLinkActive: string;
  proseText: string;
  proseHeading: string;
  proseSubheading: string;
  proseStrong: string;
  proseMuted: string;
  proseCodeBg: string;
  proseCodeText: string;
  prosePreBg: string;
  proseBorder: string;
  proseTableHead: string;
  slateScale: Record<'100' | '200' | '300' | '400' | '500' | '600' | '700' | '800' | '900', string>;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'midnight',
    label: 'Midnight',
    description: 'Глубокий тёмно-синий (Obsidian)',
    isLight: false,
    swatches: ['#0a0d13', '#0b0e14', '#131824'],
    canvas: '#0b0e14',
    rail: '#0a0d13',
    panel: '#0d1119',
    header: '#0e131c',
    input: '#090c12',
    elevated: '#131824',
    tooltip: '#161c2a',
    graphCenter: '#0e1322',
    graphEdge: '#070a10',
    graphGrid: 'rgba(148, 163, 184, 0.08)',
    graphLabel: '#cbd5e1',
    graphLabelActive: '#f8fafc',
    graphHalo: 'rgba(11, 14, 20, 0.92)',
    graphNodeStroke: '#0b0e14',
    graphLink: 'rgba(148, 163, 184, 0.5)',
    graphLinkActive: 'rgba(226, 232, 240, 0.85)',
    proseText: '#e2e8f0',
    proseHeading: '#f8fafc',
    proseSubheading: '#f1f5f9',
    proseStrong: '#f8fafc',
    proseMuted: '#cbd5e1',
    proseCodeBg: 'rgba(30, 41, 59, 0.9)',
    proseCodeText: '#93c5fd',
    prosePreBg: '#070a0f',
    proseBorder: 'rgba(148, 163, 184, 0.16)',
    proseTableHead: 'rgba(30, 41, 59, 0.7)',
    slateScale: {
      '100': '#f1f5f9',
      '200': '#e2e8f0',
      '300': '#cbd5e1',
      '400': '#94a3b8',
      '500': '#64748b',
      '600': '#475569',
      '700': '#334155',
      '800': '#1e293b',
      '900': '#0f172a',
    },
  },
  {
    id: 'carbon',
    label: 'Carbon OLED',
    description: 'Нейтральный графит без синевы',
    isLight: false,
    swatches: ['#08080a', '#0a0a0c', '#17171d'],
    canvas: '#0a0a0c',
    rail: '#08080a',
    panel: '#0e0e12',
    header: '#121217',
    input: '#070709',
    elevated: '#17171d',
    tooltip: '#1d1d24',
    graphCenter: '#121218',
    graphEdge: '#060608',
    graphGrid: 'rgba(161, 161, 170, 0.08)',
    graphLabel: '#d4d4d8',
    graphLabelActive: '#fafafa',
    graphHalo: 'rgba(10, 10, 12, 0.92)',
    graphNodeStroke: '#0a0a0c',
    graphLink: 'rgba(161, 161, 170, 0.48)',
    graphLinkActive: 'rgba(244, 244, 245, 0.88)',
    proseText: '#e4e4e7',
    proseHeading: '#fafafa',
    proseSubheading: '#f4f4f5',
    proseStrong: '#fafafa',
    proseMuted: '#d4d4d8',
    proseCodeBg: 'rgba(39, 39, 42, 0.9)',
    proseCodeText: '#a5f3fc',
    prosePreBg: '#060608',
    proseBorder: 'rgba(161, 161, 170, 0.18)',
    proseTableHead: 'rgba(39, 39, 42, 0.72)',
    slateScale: {
      '100': '#f4f4f5',
      '200': '#e4e4e7',
      '300': '#d4d4d8',
      '400': '#a1a1aa',
      '500': '#71717a',
      '600': '#52525b',
      '700': '#3f3f46',
      '800': '#27272a',
      '900': '#18181b',
    },
  },
  {
    id: 'nordic',
    label: 'Nordic Slate',
    description: 'Спокойный арктический серо-синий',
    isLight: false,
    swatches: ['#12171f', '#161b24', '#232b39'],
    canvas: '#161b24',
    rail: '#12171f',
    panel: '#1a202b',
    header: '#1d2430',
    input: '#11161e',
    elevated: '#232b39',
    tooltip: '#293242',
    graphCenter: '#1d2433',
    graphEdge: '#10151d',
    graphGrid: 'rgba(216, 222, 233, 0.08)',
    graphLabel: '#d8dee9',
    graphLabelActive: '#eceff4',
    graphHalo: 'rgba(22, 27, 36, 0.9)',
    graphNodeStroke: '#161b24',
    graphLink: 'rgba(154, 167, 188, 0.5)',
    graphLinkActive: 'rgba(236, 239, 244, 0.88)',
    proseText: '#e5e9f0',
    proseHeading: '#eceff4',
    proseSubheading: '#e5e9f0',
    proseStrong: '#eceff4',
    proseMuted: '#d8dee9',
    proseCodeBg: 'rgba(46, 52, 64, 0.92)',
    proseCodeText: '#88c0d0',
    prosePreBg: '#10141c',
    proseBorder: 'rgba(216, 222, 233, 0.16)',
    proseTableHead: 'rgba(46, 52, 64, 0.75)',
    slateScale: {
      '100': '#eceff4',
      '200': '#e5e9f0',
      '300': '#d8dee9',
      '400': '#9aa7bc',
      '500': '#758399',
      '600': '#556277',
      '700': '#434c5e',
      '800': '#2e3440',
      '900': '#242933',
    },
  },
  {
    id: 'rose-dusk',
    label: 'Rosé Pine',
    description: 'Тёплый сумеречный аметист',
    isLight: false,
    swatches: ['#110f1a', '#15131f', '#242136'],
    canvas: '#15131f',
    rail: '#110f1a',
    panel: '#191726',
    header: '#1d1b2c',
    input: '#100e18',
    elevated: '#242136',
    tooltip: '#2a2740',
    graphCenter: '#1d1930',
    graphEdge: '#0e0c16',
    graphGrid: 'rgba(196, 191, 217, 0.08)',
    graphLabel: '#c4bfd9',
    graphLabelActive: '#f2eefc',
    graphHalo: 'rgba(21, 19, 31, 0.92)',
    graphNodeStroke: '#15131f',
    graphLink: 'rgba(144, 140, 170, 0.5)',
    graphLinkActive: 'rgba(242, 238, 252, 0.88)',
    proseText: '#e0def4',
    proseHeading: '#f2eefc',
    proseSubheading: '#e0def4',
    proseStrong: '#f2eefc',
    proseMuted: '#c4bfd9',
    proseCodeBg: 'rgba(42, 39, 63, 0.9)',
    proseCodeText: '#9ccfd8',
    prosePreBg: '#0e0c16',
    proseBorder: 'rgba(196, 191, 217, 0.16)',
    proseTableHead: 'rgba(42, 39, 63, 0.75)',
    slateScale: {
      '100': '#f2eefc',
      '200': '#e0def4',
      '300': '#c4bfd9',
      '400': '#908caa',
      '500': '#6e6a86',
      '600': '#524f67',
      '700': '#403d52',
      '800': '#2a273f',
      '900': '#1f1d2e',
    },
  },
  {
    id: 'forest',
    label: 'Evergreen',
    description: 'Глубокий хвойный изумруд',
    isLight: false,
    swatches: ['#080e0c', '#0b1210', '#16231e'],
    canvas: '#0b1210',
    rail: '#080e0c',
    panel: '#0f1714',
    header: '#121c18',
    input: '#070c0a',
    elevated: '#16231e',
    tooltip: '#1b2b25',
    graphCenter: '#0f1d18',
    graphEdge: '#060a08',
    graphGrid: 'rgba(134, 166, 154, 0.08)',
    graphLabel: '#b6d7ca',
    graphLabelActive: '#ecfdf5',
    graphHalo: 'rgba(11, 18, 16, 0.92)',
    graphNodeStroke: '#0b1210',
    graphLink: 'rgba(134, 166, 154, 0.48)',
    graphLinkActive: 'rgba(236, 253, 245, 0.88)',
    proseText: '#d1fae5',
    proseHeading: '#ecfdf5',
    proseSubheading: '#d1fae5',
    proseStrong: '#ecfdf5',
    proseMuted: '#b6d7ca',
    proseCodeBg: 'rgba(30, 49, 42, 0.9)',
    proseCodeText: '#6ee7b7',
    prosePreBg: '#060a08',
    proseBorder: 'rgba(134, 166, 154, 0.16)',
    proseTableHead: 'rgba(30, 49, 42, 0.72)',
    slateScale: {
      '100': '#ecfdf5',
      '200': '#d1fae5',
      '300': '#b6d7ca',
      '400': '#86a69a',
      '500': '#607c71',
      '600': '#435c52',
      '700': '#30473e',
      '800': '#1e312a',
      '900': '#13211c',
    },
  },
  {
    id: 'paper',
    label: 'Paper Light',
    description: 'Светлая тёплая бумага для чтения',
    isLight: true,
    swatches: ['#efece6', '#faf8f5', '#ffffff'],
    canvas: '#faf8f5',
    rail: '#efece6',
    panel: '#f4f1eb',
    header: '#ebe7df',
    input: '#ffffff',
    elevated: '#ffffff',
    tooltip: '#ffffff',
    graphCenter: '#faf8f5',
    graphEdge: '#ece7dd',
    graphGrid: 'rgba(15, 23, 42, 0.07)',
    graphLabel: '#334155',
    graphLabelActive: '#0f172a',
    graphHalo: 'rgba(250, 248, 245, 0.94)',
    graphNodeStroke: '#faf8f5',
    graphLink: 'rgba(100, 116, 139, 0.45)',
    graphLinkActive: 'rgba(15, 23, 42, 0.85)',
    proseText: '#1e293b',
    proseHeading: '#0f172a',
    proseSubheading: '#0f172a',
    proseStrong: '#0f172a',
    proseMuted: '#475569',
    proseCodeBg: 'rgba(226, 220, 210, 0.65)',
    proseCodeText: '#1d4ed8',
    prosePreBg: '#f1ede4',
    proseBorder: 'rgba(15, 23, 42, 0.14)',
    proseTableHead: 'rgba(226, 220, 210, 0.65)',
    slateScale: {
      '100': '#0f172a',
      '200': '#1e293b',
      '300': '#334155',
      '400': '#475569',
      '500': '#64748b',
      '600': '#94a3b8',
      '700': '#cbd5e1',
      '800': '#e2dcd2',
      '900': '#ebe6dc',
    },
  },
];

export interface AccentPreset {
  id: string;
  label: string;
  hex: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: 'indigo', label: 'Индиго', hex: '#6366f1' },
  { id: 'violet', label: 'Аметист', hex: '#8b5cf6' },
  { id: 'sky', label: 'Небо', hex: '#0ea5e9' },
  { id: 'emerald', label: 'Изумруд', hex: '#10b981' },
  { id: 'amber', label: 'Янтарь', hex: '#f59e0b' },
  { id: 'rose', label: 'Рубин', hex: '#f43f5e' },
  { id: 'orange', label: 'Терракота', hex: '#f97316' },
];

export interface UiFontPreset {
  id: UiFontId;
  label: string;
  subtitle: string;
  stack: string;
}

export const UI_FONT_PRESETS: UiFontPreset[] = [
  {
    id: 'inter',
    label: 'Inter',
    subtitle: 'Нейтральный UI-гротеск',
    stack: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  },
  {
    id: 'manrope',
    label: 'Manrope',
    subtitle: 'Мягкая геометрия, отличная кириллица',
    stack: '"Manrope", "Inter", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    id: 'ibm-plex',
    label: 'IBM Plex Sans',
    subtitle: 'Инженерный и аналитический стиль',
    stack: '"IBM Plex Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    id: 'literata',
    label: 'Literata',
    subtitle: 'Книжная антиква для глубокого чтения',
    stack: '"Literata", Georgia, "Times New Roman", serif',
  },
  {
    id: 'mono',
    label: 'JetBrains Mono',
    subtitle: 'Терминальная эстетика во всём UI',
    stack: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  },
];

export interface MonoFontPreset {
  id: MonoFontId;
  label: string;
  stack: string;
}

export const MONO_FONT_PRESETS: MonoFontPreset[] = [
  {
    id: 'jetbrains',
    label: 'JetBrains Mono',
    stack: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  {
    id: 'ibm-mono',
    label: 'IBM Plex Mono',
    stack: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  {
    id: 'system',
    label: 'Системный',
    stack: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
];

export const TEXT_SCALE_PRESETS: Array<{
  id: TextScaleId;
  label: string;
  proseSize: string;
  chatSize: string;
}> = [
  { id: 'compact', label: 'Компактный', proseSize: '0.84rem', chatSize: '12px' },
  { id: 'default', label: 'Стандарт', proseSize: '0.9375rem', chatSize: '13px' },
  { id: 'large', label: 'Крупный', proseSize: '1.04rem', chatSize: '14.5px' },
  { id: 'xlarge', label: 'Максимум', proseSize: '1.14rem', chatSize: '16px' },
];

export const READING_WIDTH_PRESETS: Array<{
  id: ReadingWidthId;
  label: string;
  maxWidth: string;
}> = [
  { id: 'narrow', label: 'Узкая', maxWidth: '680px' },
  { id: 'default', label: 'Стандарт', maxWidth: '768px' },
  { id: 'wide', label: 'Широкая', maxWidth: '960px' },
  { id: 'full', label: '100%', maxWidth: '100%' },
];

export const RADIUS_PRESETS: Array<{
  id: RadiusId;
  label: string;
  md: string;
  lg: string;
  xl: string;
  xxl: string;
}> = [
  { id: 'sharp', label: 'Острые', md: '0.25rem', lg: '0.35rem', xl: '0.45rem', xxl: '0.6rem' },
  { id: 'default', label: 'Стандарт', md: '0.375rem', lg: '0.5rem', xl: '0.75rem', xxl: '1rem' },
  { id: 'soft', label: 'Мягкие', md: '0.55rem', lg: '0.75rem', xl: '1.05rem', xxl: '1.35rem' },
];

function normalizeHex(raw: unknown, fallback = DEFAULT_APPEARANCE.accentHex): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `#${[r, g, bl].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')}`;
}

export function loadAppearance(): AppearanceSettings {
  try {
    const raw = window.localStorage.getItem(LS_APPEARANCE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>;
    return {
      theme: THEME_PRESETS.some((t) => t.id === parsed.theme)
        ? (parsed.theme as ThemeId)
        : DEFAULT_APPEARANCE.theme,
      accentHex: normalizeHex(parsed.accentHex),
      uiFont: UI_FONT_PRESETS.some((f) => f.id === parsed.uiFont)
        ? (parsed.uiFont as UiFontId)
        : DEFAULT_APPEARANCE.uiFont,
      monoFont: MONO_FONT_PRESETS.some((f) => f.id === parsed.monoFont)
        ? (parsed.monoFont as MonoFontId)
        : DEFAULT_APPEARANCE.monoFont,
      textScale: TEXT_SCALE_PRESETS.some((s) => s.id === parsed.textScale)
        ? (parsed.textScale as TextScaleId)
        : DEFAULT_APPEARANCE.textScale,
      readingWidth: READING_WIDTH_PRESETS.some((w) => w.id === parsed.readingWidth)
        ? (parsed.readingWidth as ReadingWidthId)
        : DEFAULT_APPEARANCE.readingWidth,
      radius: RADIUS_PRESETS.some((r) => r.id === parsed.radius)
        ? (parsed.radius as RadiusId)
        : DEFAULT_APPEARANCE.radius,
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function saveAppearance(settings: AppearanceSettings): void {
  try {
    window.localStorage.setItem(LS_APPEARANCE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors in restricted environments
  }
}

export function applyAppearanceToDocument(settings: AppearanceSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const theme = THEME_PRESETS.find((t) => t.id === settings.theme) ?? THEME_PRESETS[0];
  const uiFont = UI_FONT_PRESETS.find((f) => f.id === settings.uiFont) ?? UI_FONT_PRESETS[0];
  const monoFont = MONO_FONT_PRESETS.find((f) => f.id === settings.monoFont) ?? MONO_FONT_PRESETS[0];
  const scale = TEXT_SCALE_PRESETS.find((s) => s.id === settings.textScale) ?? TEXT_SCALE_PRESETS[1];
  const width =
    READING_WIDTH_PRESETS.find((w) => w.id === settings.readingWidth) ?? READING_WIDTH_PRESETS[1];
  const radius = RADIUS_PRESETS.find((r) => r.id === settings.radius) ?? RADIUS_PRESETS[1];
  const accentHex = normalizeHex(settings.accentHex);
  const accentRgb = parseHexRgb(accentHex);

  root.dataset.theme = theme.id;
  root.style.colorScheme = theme.isLight ? 'light' : 'dark';
  root.classList.toggle('dark', !theme.isLight);

  // Surface backgrounds
  root.style.setProperty('--ui-bg-canvas', theme.canvas);
  root.style.setProperty('--ui-bg-rail', theme.rail);
  root.style.setProperty('--ui-bg-panel', theme.panel);
  root.style.setProperty('--ui-bg-header', theme.header);
  root.style.setProperty('--ui-bg-input', theme.input);
  root.style.setProperty('--ui-bg-elevated', theme.elevated);
  root.style.setProperty('--ui-bg-tooltip', theme.tooltip);

  // Graph canvas tokens
  root.style.setProperty('--ui-graph-center', theme.graphCenter);
  root.style.setProperty('--ui-graph-edge', theme.graphEdge);
  root.style.setProperty('--ui-graph-grid', theme.graphGrid);
  root.style.setProperty('--ui-graph-label', theme.graphLabel);
  root.style.setProperty('--ui-graph-label-active', theme.graphLabelActive);
  root.style.setProperty('--ui-graph-halo', theme.graphHalo);
  root.style.setProperty('--ui-graph-node-stroke', theme.graphNodeStroke);
  root.style.setProperty('--ui-graph-link', theme.graphLink);
  root.style.setProperty('--ui-graph-link-active', theme.graphLinkActive);

  // Prose tokens
  root.style.setProperty('--ui-prose-text', theme.proseText);
  root.style.setProperty('--ui-prose-heading', theme.proseHeading);
  root.style.setProperty('--ui-prose-subheading', theme.proseSubheading);
  root.style.setProperty('--ui-prose-strong', theme.proseStrong);
  root.style.setProperty('--ui-prose-muted', theme.proseMuted);
  root.style.setProperty('--ui-prose-code-bg', theme.proseCodeBg);
  root.style.setProperty('--ui-prose-code-text', theme.proseCodeText);
  root.style.setProperty('--ui-prose-pre-bg', theme.prosePreBg);
  root.style.setProperty('--ui-prose-border', theme.proseBorder);
  root.style.setProperty('--ui-prose-table-head', theme.proseTableHead);

  // Slate scale overrides
  for (const [step, color] of Object.entries(theme.slateScale)) {
    root.style.setProperty(`--color-slate-${step}`, color);
  }

  // Dynamic accent scale (dark vs light contrast adaptation for 100..400 tints)
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [0, 0, 0];
  root.style.setProperty('--ui-accent-hex', accentHex);
  root.style.setProperty('--ui-accent-rgb', `${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}`);

  if (theme.isLight) {
    root.style.setProperty('--color-indigo-100', mixRgb(accentRgb, black, 0.55));
    root.style.setProperty('--color-indigo-200', mixRgb(accentRgb, black, 0.42));
    root.style.setProperty('--color-indigo-300', mixRgb(accentRgb, black, 0.28));
    root.style.setProperty('--color-indigo-400', mixRgb(accentRgb, black, 0.14));
  } else {
    root.style.setProperty('--color-indigo-100', mixRgb(accentRgb, white, 0.82));
    root.style.setProperty('--color-indigo-200', mixRgb(accentRgb, white, 0.68));
    root.style.setProperty('--color-indigo-300', mixRgb(accentRgb, white, 0.48));
    root.style.setProperty('--color-indigo-400', mixRgb(accentRgb, white, 0.25));
  }
  root.style.setProperty('--color-indigo-500', accentHex);
  root.style.setProperty('--color-indigo-600', mixRgb(accentRgb, black, 0.14));
  root.style.setProperty('--color-indigo-700', mixRgb(accentRgb, black, 0.28));

  // Typography, scale, reading width & radius
  root.style.setProperty('--ui-font-sans', uiFont.stack);
  root.style.setProperty('--ui-font-mono', monoFont.stack);
  root.style.setProperty('--font-sans', uiFont.stack);
  root.style.setProperty('--font-mono', monoFont.stack);
  root.style.setProperty('--ui-prose-size', scale.proseSize);
  root.style.setProperty('--ui-chat-size', scale.chatSize);
  root.style.setProperty('--ui-reading-max-w', width.maxWidth);
  root.style.setProperty('--radius-md', radius.md);
  root.style.setProperty('--radius-lg', radius.lg);
  root.style.setProperty('--radius-xl', radius.xl);
  root.style.setProperty('--radius-2xl', radius.xxl);

  window.dispatchEvent(new CustomEvent('synapse:appearance-change'));
}

export function useAppearance() {
  const [appearance, setAppearance] = useState<AppearanceSettings>(loadAppearance);

  useEffect(() => {
    applyAppearanceToDocument(appearance);
    saveAppearance(appearance);
  }, [appearance]);

  const updateAppearance = useCallback((patch: Partial<AppearanceSettings>) => {
    setAppearance((prev) => ({
      ...prev,
      ...patch,
      accentHex:
        patch.accentHex !== undefined ? normalizeHex(patch.accentHex, prev.accentHex) : prev.accentHex,
    }));
  }, []);

  const resetAppearance = useCallback(() => {
    setAppearance(DEFAULT_APPEARANCE);
  }, []);

  return {
    appearance,
    updateAppearance,
    resetAppearance,
  };
}
