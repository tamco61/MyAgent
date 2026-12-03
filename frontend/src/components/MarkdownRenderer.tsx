import { useMemo } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Link2, PlusCircle } from 'lucide-react';
import type { NoteSummary } from '../types';
import { preprocessWikilinks, resolveWikilink } from '../utils/wikilinks';

interface MarkdownRendererProps {
  content: string;
  notes: NoteSummary[];
  onWikilinkClick: (target: string, resolvedPath: string | null) => void;
  compact?: boolean;
  className?: string;
}

export function MarkdownRenderer({
  content,
  notes,
  onWikilinkClick,
  compact = false,
  className = '',
}: MarkdownRendererProps) {
  const processed = useMemo(() => preprocessWikilinks(content), [content]);

  return (
    <div className={`obsidian-prose ${compact ? 'obsidian-prose-compact' : ''} ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => (url.startsWith('wikilink://') ? url : defaultUrlTransform(url))}
        components={{
          a: ({ href, children, ...props }) => {
            if (href && href.startsWith('wikilink://')) {
              const rawEncoded = href.slice('wikilink://'.length);
              let target = rawEncoded;
              try {
                target = decodeURIComponent(rawEncoded);
              } catch {
                target = rawEncoded;
              }
              const resolved = resolveWikilink(target, notes);
              return (
                <a
                  href={href}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onWikilinkClick(target, resolved);
                  }}
                  title={
                    resolved
                      ? `Открыть заметку: ${resolved}`
                      : `Заметка «${target}» не найдена — нажмите, чтобы создать`
                  }
                  className={`wikilink-pill ${
                    resolved ? 'wikilink-pill-resolved' : 'wikilink-pill-missing'
                  }`}
                >
                  {resolved ? (
                    <Link2 className="w-3 h-3 shrink-0 opacity-80" />
                  ) : (
                    <PlusCircle className="w-3 h-3 shrink-0 opacity-80" />
                  )}
                  <span>{children}</span>
                </a>
              );
            }

            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                {...props}
              >
                {children}
              </a>
            );
          },
          table: ({ children, ...props }) => (
            <div className="obsidian-table-wrap">
              <table {...props}>{children}</table>
            </div>
          ),
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}
