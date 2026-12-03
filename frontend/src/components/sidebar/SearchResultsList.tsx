import { Loader2 } from 'lucide-react';
import type { RagHit } from '../../types';
import { getFolderColor } from '../../utils/wikilinks';

const RU_VOWELS = new Set('аеёийоуыьэюя'.split(''));

function extractQueryMatchTerms(query: string): string[] {
  const rawTokens = query.toLowerCase().match(/[a-zа-яё0-9_]{2,}/giu) ?? [];
  const terms: string[] = [];
  for (const t of rawTokens) {
    terms.push(t);
    if (t.length >= 5 && /^[а-яё]+$/u.test(t) && RU_VOWELS.has(t[t.length - 1])) {
      terms.push(t.slice(0, -1));
    }
  }
  return Array.from(new Set(terms));
}

function buildSnippet(
  text: string,
  query: string,
  maxLen = 170
): { text: string; terms: string[] } {
  const clean = text
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[^\n]*\n?|```/g, ' '))
    .replace(/^[#>*\-\s]+/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!clean) return { text: '', terms: [] };

  const terms = extractQueryMatchTerms(query);
  const low = clean.toLowerCase();

  let bestIdx = -1;
  for (const term of terms) {
    const idx = low.indexOf(term);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }

  let start = 0;
  if (bestIdx > 45) {
    start = bestIdx - 45;
    if (!/\s/.test(clean[start - 1])) {
      const nextWs = clean.indexOf(' ', start);
      if (nextWs !== -1 && nextWs < bestIdx) {
        start = nextWs + 1;
      }
    }
  }

  let end = Math.min(clean.length, start + maxLen);
  if (end < clean.length) {
    const lastWs = clean.lastIndexOf(' ', end);
    if (lastWs > start + Math.floor(maxLen * 0.5)) {
      end = lastWs;
    }
  }

  let out = clean.slice(start, end).trim();
  if (start > 0) out = `…${out}`;
  if (end < clean.length) out = `${out}…`;
  return { text: out, terms };
}

function renderHighlightedSnippet(snippet: string, terms: string[]) {
  if (!snippet || terms.length === 0) return snippet;
  const escaped = [...terms]
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return snippet;
  const re = new RegExp(`(${escaped.join('|')})`, 'giu');
  const parts = snippet.split(re);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="bg-indigo-500/30 text-indigo-100 rounded px-0.5">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

interface SearchResultsListProps {
  searchQuery: string;
  searching: boolean;
  searchError: string | null;
  hits: RagHit[];
  activeNotePath: string | null;
  activeQueryTagPrefixes: string[];
  onSelectNote: (path: string) => void;
}

export function SearchResultsList({
  searchQuery,
  searching,
  searchError,
  hits,
  activeNotePath,
  activeQueryTagPrefixes,
  onSelectNote,
}: SearchResultsListProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between px-1 text-[10px] uppercase tracking-wider text-slate-500">
        <span>{searchQuery.includes('#') ? 'Поиск по тегам и RAG' : 'Результаты RAG'}</span>
        {searching && <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />}
      </div>

      {searchError && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2">
          {searchError}
        </div>
      )}

      {!searching && hits.length === 0 && !searchError && (
        <div className="text-xs text-slate-500 px-2 py-4 text-center">
          Ничего не найдено по запросу «{searchQuery}»
        </div>
      )}

      {hits.map((hit) => {
        const fStyle = getFolderColor(hit.note_path);
        let displayHeading = hit.heading.trim();
        const titleTrim = hit.title.trim();
        const titlePrefix = `${titleTrim} > `;
        if (displayHeading.toLowerCase().startsWith(titlePrefix.toLowerCase())) {
          displayHeading = displayHeading.slice(titlePrefix.length).trim();
        }
        if (displayHeading.toLowerCase() === titleTrim.toLowerCase()) {
          displayHeading = '';
        }
        const textOnlyQuery = searchQuery
          .replace(/(?:^|\s)#(?:"[^"]*"|[A-Za-zА-Яа-яЁё0-9_/-]+)/gu, ' ')
          .trim();
        const snippet = buildSnippet(hit.text, textOnlyQuery || searchQuery);
        const showHitTags = Boolean(hit.tags?.length) && searchQuery.includes('#');
        return (
          <button
            key={`${hit.id}-${hit.note_path}`}
            type="button"
            onClick={() => onSelectNote(hit.note_path)}
            className={`block w-full text-left p-2 rounded-lg border transition cursor-pointer overflow-hidden ${
              activeNotePath === hit.note_path
                ? 'bg-indigo-500/15 border-indigo-400/35'
                : 'bg-slate-900/60 hover:bg-slate-800/80 border-slate-800/80'
            }`}
          >
            <div className="flex items-center gap-1.5 mb-0.5">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${fStyle.dotClass}`} />
              <span className="text-xs font-medium text-slate-100 truncate flex-1">
                {hit.title}
              </span>
              {hit.in_scope && (
                <span className="text-[9px] px-1 py-0.2 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 shrink-0">
                  фокус
                </span>
              )}
            </div>
            {displayHeading && (
              <div className="text-[10px] text-cyan-300/80 font-mono truncate mb-1">
                {displayHeading}
              </div>
            )}
            <p className="text-[11px] text-slate-400 line-clamp-2 leading-snug break-words">
              {renderHighlightedSnippet(snippet.text, snippet.terms)}
            </p>
            {showHitTags && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                {hit.tags!.slice(0, 4).map((t) => {
                  const matched = activeQueryTagPrefixes.some((p) =>
                    t.toLowerCase().startsWith(p)
                  );
                  return (
                    <span
                      key={t}
                      className={`text-[9px] px-1.5 py-0.2 rounded-full border ${
                        matched
                          ? 'bg-indigo-500/25 border-indigo-400/45 text-indigo-100'
                          : 'bg-slate-800/80 border-slate-700/70 text-slate-400'
                      }`}
                    >
                      #{t}
                    </span>
                  );
                })}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
