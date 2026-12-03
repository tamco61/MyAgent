import type { NoteSummary } from '../types';

const WIKILINK_PATTERN = /\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g;

/**
 * Replace [[Target|Alias]] and [[Target]] outside fenced and inline code blocks
 * with safe [Alias](wikilink://encodedTarget) links for react-markdown.
 */
export function preprocessWikilinks(markdown: string): string {
  if (!markdown) return '';

  // Split by fenced code blocks (```...```) first so code snippets remain untouched
  const fencedParts = markdown.split(/(```[\s\S]*?```)/g);
  return fencedParts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // inside ```...```
      // Also preserve inline code spans `...`
      const inlineParts = part.split(/(`[^`\n]+`)/g);
      return inlineParts
        .map((sub, subIdx) => {
          if (subIdx % 2 === 1) return sub;
          return sub.replace(
            WIKILINK_PATTERN,
            (_match, rawTarget: string, rawHeading: string | undefined, rawAlias: string | undefined) => {
              const target = rawTarget.trim();
              const label = (rawAlias?.trim() || (rawHeading ? `${target}#${rawHeading.trim()}` : target));
              const safeLabel = label.replace(/\[/g, '\\[').replace(/\]/g, '\\]');
              const encodedTarget = encodeURIComponent(target)
                .replace(/\(/g, '%28')
                .replace(/\)/g, '%29');
              return `[${safeLabel}](wikilink://${encodedTarget})`;
            }
          );
        })
        .join('');
    })
    .join('');
}

/**
 * Resolve a wikilink target string against the vault notes list by path, stem, or title.
 */
export function resolveWikilink(target: string, notes: NoteSummary[]): string | null {
  const clean = target.trim().toLowerCase().replace(/\\/g, '/');
  if (!clean) return null;

  const stripExt = (p: string) => p.replace(/\.(md|txt)$/i, '');
  const cleanNoExt = stripExt(clean);
  const cleanUnder = cleanNoExt.replace(/\s+/g, '_');

  // 1. Exact relative path or path without extension
  for (const n of notes) {
    const pLow = n.path.toLowerCase();
    const pNoExt = stripExt(pLow);
    if (pLow === clean || pNoExt === cleanNoExt) {
      return n.path;
    }
  }

  // 2. Filename stem (with spaces or underscores)
  for (const n of notes) {
    const fileName = n.path.split('/').pop() ?? n.path;
    const stem = stripExt(fileName).toLowerCase();
    if (stem === cleanNoExt || stem === cleanUnder || stem.replace(/_/g, ' ') === cleanNoExt) {
      return n.path;
    }
  }

  // 3. Note title match
  for (const n of notes) {
    const titleLow = n.title.trim().toLowerCase();
    if (titleLow === clean || titleLow === cleanNoExt) {
      return n.path;
    }
  }

  return null;
}

export interface FolderColorStyle {
  hex: string;
  badgeClass: string;
  dotClass: string;
  label: string;
}

const FOLDER_PALETTE: Array<Omit<FolderColorStyle, 'label'>> = [
  {
    hex: '#22d3ee',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    dotClass: 'bg-cyan-400',
  },
  {
    hex: '#34d399',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dotClass: 'bg-emerald-400',
  },
  {
    hex: '#fbbf24',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dotClass: 'bg-amber-400',
  },
  {
    hex: '#a78bfa',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    dotClass: 'bg-violet-400',
  },
  {
    hex: '#fb7185',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    dotClass: 'bg-rose-400',
  },
  {
    hex: '#38bdf8',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    dotClass: 'bg-sky-400',
  },
];

export function getFolderColor(folderOrPath: string): FolderColorStyle {
  const topRaw = (folderOrPath.split('/')[0] || '').trim();
  const top = topRaw.toLowerCase();
  if (!top || top === 'root') {
    return {
      hex: '#94a3b8',
      badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
      dotClass: 'bg-slate-400',
      label: 'Vault',
    };
  }
  let hash = 2166136261;
  for (let i = 0; i < top.length; i++) {
    hash ^= top.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const entry = FOLDER_PALETTE[(hash >>> 0) % FOLDER_PALETTE.length];
  return {
    ...entry,
    label: topRaw,
  };
}

export function suggestPathFromTitle(titleOrTarget: string, folder = ''): string {
  const cleaned = titleOrTarget
    .trim()
    .replace(/\.md$/i, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '_')
    .slice(0, 72);
  const safeName = cleaned || 'New_Note';
  const cleanFolder = folder.trim().replace(/^\/+|\/+$/g, '');
  return cleanFolder ? `${cleanFolder}/${safeName}.md` : `${safeName}.md`;
}
