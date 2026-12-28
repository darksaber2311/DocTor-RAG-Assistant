import { Fragment, memo, useMemo, type ReactNode } from 'react';
import type { CitationRecord } from '../types/api';
import {
  parseMarkdown,
  type BlockNode,
  type InlineNode,
  type TableAlign,
} from '../utils/markdown';

interface MarkdownMessageProps {
  content: string;
  citations?: CitationRecord[];
  activeSourceNumber?: number | null;
  onSelectCitation?: (sourceNumber: number) => void;
  getExcerptPanelId?: (sourceNumber: number) => string | undefined;
}

const ALIGN_CLASS: Record<TableAlign, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

/** Safe page label formatter that never emits "Page undefined". */
export function formatCitationPageRange(
  citation: Partial<CitationRecord> | null | undefined,
): string | null {
  if (!citation || typeof citation.page_start !== 'number' || !Number.isFinite(citation.page_start)) {
    return null;
  }
  if (
    typeof citation.page_end === 'number' &&
    Number.isFinite(citation.page_end) &&
    citation.page_end !== citation.page_start
  ) {
    return `Pages ${citation.page_start}–${citation.page_end}`;
  }
  return `Page ${citation.page_start}`;
}

/**
 * Filter/normalize potentially malformed runtime citation arrays and keep
 * first-wins ordering when duplicate source_number values appear.
 */
export function normalizeCitations(raw: unknown): CitationRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seenSources = new Set<number>();
  const result: CitationRecord[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<CitationRecord>;
    if (
      typeof rec.source_number !== 'number' ||
      !Number.isSafeInteger(rec.source_number) ||
      rec.source_number <= 0
    ) {
      continue;
    }
    if (seenSources.has(rec.source_number)) {
      continue;
    }
    seenSources.add(rec.source_number);
    result.push({
      source_number: rec.source_number,
      chunk_id: typeof rec.chunk_id === 'string' && rec.chunk_id ? rec.chunk_id : `source-${rec.source_number}`,
      document_id: typeof rec.document_id === 'string' ? rec.document_id : '',
      filename: typeof rec.filename === 'string' && rec.filename.trim() ? rec.filename : 'Unknown document',
      chunk_index:
        typeof rec.chunk_index === 'number' && Number.isSafeInteger(rec.chunk_index) && rec.chunk_index >= 0
          ? rec.chunk_index
          : 0,
      page_start:
        typeof rec.page_start === 'number' && Number.isFinite(rec.page_start)
          ? rec.page_start
          : null,
      page_end:
        typeof rec.page_end === 'number' && Number.isFinite(rec.page_end)
          ? rec.page_end
          : null,
      pages: Array.isArray(rec.pages)
        ? rec.pages.filter((p): p is number => typeof p === 'number' && Number.isFinite(p))
        : [],
      distance:
        typeof rec.distance === 'number' && Number.isFinite(rec.distance)
          ? rec.distance
          : Number.NaN,
      text: typeof rec.text === 'string' ? rec.text : '',
    });
  }

  return result;
}

function isMailtoHref(href: string): boolean {
  return href.toLowerCase().startsWith('mailto:');
}

function renderInlineNodes(
  nodes: InlineNode[],
  citationMap: Map<number, CitationRecord>,
  activeSourceNumber: number | null | undefined,
  onSelectCitation: ((sourceNumber: number) => void) | undefined,
  getExcerptPanelId: ((sourceNumber: number) => string | undefined) | undefined,
  keyPrefix: string,
): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;

    switch (node.type) {
      case 'text':
        return <Fragment key={key}>{node.value}</Fragment>;

      case 'break':
        return <br key={key} />;

      case 'strong':
        return (
          <strong key={key} className="font-semibold text-ink">
            {renderInlineNodes(
              node.children,
              citationMap,
              activeSourceNumber,
              onSelectCitation,
              getExcerptPanelId,
              key,
            )}
          </strong>
        );

      case 'em':
        return (
          <em key={key} className="italic">
            {renderInlineNodes(
              node.children,
              citationMap,
              activeSourceNumber,
              onSelectCitation,
              getExcerptPanelId,
              key,
            )}
          </em>
        );

      case 'strike':
        return (
          <del key={key} className="text-ink-muted line-through">
            {renderInlineNodes(
              node.children,
              citationMap,
              activeSourceNumber,
              onSelectCitation,
              getExcerptPanelId,
              key,
            )}
          </del>
        );

      case 'code':
        return (
          <code
            key={key}
            className="rounded-md border border-border/80 bg-ivory px-1.5 py-0.5 font-mono text-[12.5px] text-accent-text break-words"
          >
            {node.value}
          </code>
        );

      case 'link': {
        const external = !isMailtoHref(node.href);
        return (
          <a
            key={key}
            href={node.href}
            target={external ? '_blank' : undefined}
            rel={external ? 'noopener noreferrer' : undefined}
            className="font-medium text-accent-text underline decoration-accent-secondary/70 underline-offset-2 transition-colors hover:text-accent hover:decoration-accent"
          >
            {renderInlineNodes(
              node.label,
              citationMap,
              activeSourceNumber,
              onSelectCitation,
              getExcerptPanelId,
              key,
            )}
          </a>
        );
      }

      case 'citation': {
        const citation = citationMap.get(node.sourceNumber);
        const isActive = activeSourceNumber === node.sourceNumber;
        const pageLabel = formatCitationPageRange(citation);
        const pageSuffix = pageLabel ? ` (${pageLabel})` : '';
        const panelId = isActive && getExcerptPanelId ? getExcerptPanelId(node.sourceNumber) : undefined;

        if (!citation || !onSelectCitation) {
          return (
            <span
              key={key}
              className="mx-0.5 inline-flex items-center rounded border border-border/70 bg-beige/70 px-1.5 py-px align-baseline text-[10.5px] font-medium leading-tight tabular-nums text-ink-muted"
            >
              Source {node.sourceNumber}
            </span>
          );
        }

        return (
          <button
            key={key}
            type="button"
            onClick={() => onSelectCitation(node.sourceNumber)}
            aria-expanded={isActive}
            aria-controls={panelId}
            aria-label={`Inspect Source ${node.sourceNumber}: ${citation.filename}${pageSuffix}`}
            title={`Source ${node.sourceNumber}: ${citation.filename}${pageSuffix}`}
            className={`mx-0.5 inline-flex min-h-[20px] items-center rounded border px-1.5 py-0.5 align-baseline text-[10.5px] font-medium leading-tight tabular-nums transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-secondary ${
              isActive
                ? 'border-accent-secondary bg-accent-soft text-accent-text'
                : 'border-border bg-beige/85 text-ink-secondary hover:border-border-strong hover:bg-sand hover:text-accent-text'
            }`}
          >
            Source {node.sourceNumber}
          </button>
        );
      }

      default:
        return null;
    }
  });
}

function renderBlockNodes(
  blocks: BlockNode[],
  citationMap: Map<number, CitationRecord>,
  activeSourceNumber: number | null | undefined,
  onSelectCitation: ((sourceNumber: number) => void) | undefined,
  getExcerptPanelId: ((sourceNumber: number) => string | undefined) | undefined,
  keyPrefix: string,
  quoteDepth = 0,
): ReactNode[] {
  return blocks.map((block, index) => {
    const key = `${keyPrefix}-b${index}`;

    switch (block.type) {
      case 'heading': {
        const children = renderInlineNodes(
          block.children,
          citationMap,
          activeSourceNumber,
          onSelectCitation,
          getExcerptPanelId,
          key,
        );
        // Offset by +1 to keep the page <h1> unique while preserving semantic hierarchy (H1->h2 .. H5/H6->h6).
        switch (block.depth) {
          case 1:
            return (
              <h2
                key={key}
                className="mt-5 border-b border-border/70 pb-1.5 text-[16px] font-semibold tracking-tight text-ink first:mt-0"
              >
                {children}
              </h2>
            );
          case 2:
            return (
              <h3
                key={key}
                className="mt-4 text-[15px] font-semibold tracking-tight text-ink first:mt-0"
              >
                {children}
              </h3>
            );
          case 3:
            return (
              <h4
                key={key}
                className="mt-3.5 text-[14px] font-semibold text-ink first:mt-0"
              >
                {children}
              </h4>
            );
          case 4:
            return (
              <h5
                key={key}
                className="mt-3 text-[13px] font-semibold text-ink-secondary first:mt-0"
              >
                {children}
              </h5>
            );
          default:
            return (
              <h6
                key={key}
                className="mt-3 text-[12px] font-semibold uppercase tracking-wide text-ink-muted first:mt-0"
              >
                {children}
              </h6>
            );
        }
      }

      case 'paragraph':
        return (
          <p
            key={key}
            className="text-[14px] leading-[1.65] text-ink break-words"
          >
            {renderInlineNodes(
              block.children,
              citationMap,
              activeSourceNumber,
              onSelectCitation,
              getExcerptPanelId,
              key,
            )}
          </p>
        );

      case 'code':
        return (
          <div
            key={key}
            className="overflow-hidden rounded-xl border border-border bg-ivory"
          >
            {block.language && (
              <div className="border-b border-border bg-beige/65 px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                {block.language}
              </div>
            )}
            <pre className="overflow-x-auto p-3.5 font-mono text-[12.5px] leading-relaxed text-ink">
              <code>{block.value}</code>
            </pre>
          </div>
        );

      case 'blockquote':
        return (
          <blockquote
            key={key}
            className={
              quoteDepth < 3
                ? 'space-y-2 rounded-r-lg border-l-2 border-accent-secondary bg-beige/45 py-2 pl-4 pr-3 text-[13.5px] leading-relaxed text-ink-secondary'
                : 'space-y-2 text-[13.5px] leading-relaxed text-ink-secondary'
            }
          >
            {renderBlockNodes(
              block.children,
              citationMap,
              activeSourceNumber,
              onSelectCitation,
              getExcerptPanelId,
              key,
              quoteDepth + 1,
            )}
          </blockquote>
        );

      case 'list': {
        const ListTag = block.ordered ? 'ol' : 'ul';
        const listStyle = block.ordered
          ? 'list-decimal marker:text-ink-muted marker:font-medium marker:tabular-nums'
          : 'list-disc marker:text-accent-secondary';

        return (
          <ListTag
            key={key}
            start={block.ordered && block.start !== 1 ? block.start : undefined}
            className={`space-y-1.5 pl-5 text-[14px] leading-[1.62] text-ink ${listStyle}`}
          >
            {block.items.map((item, itemIdx) => {
              const itemKey = `${key}-i${itemIdx}`;
              return (
                <li key={itemKey} className="space-y-1.5 pl-1 break-words">
                  {item.content.length > 0 && (
                    <span>
                      {renderInlineNodes(
                        item.content,
                        citationMap,
                        activeSourceNumber,
                        onSelectCitation,
                        getExcerptPanelId,
                        itemKey,
                      )}
                    </span>
                  )}
                  {item.children.length > 0 && (
                    <div className="mt-1.5 space-y-2">
                      {renderBlockNodes(
                        item.children,
                        citationMap,
                        activeSourceNumber,
                        onSelectCitation,
                        getExcerptPanelId,
                        `${itemKey}-sub`,
                        quoteDepth,
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ListTag>
        );
      }

      case 'table':
        return (
          <div
            key={key}
            className="overflow-x-auto rounded-xl border border-border bg-ivory"
          >
            <table className="min-w-full border-collapse text-[13px] leading-snug">
              <thead className="border-b border-border bg-beige/70 text-ink">
                <tr>
                  {block.headers.map((headerCells, colIdx) => (
                    <th
                      key={`${key}-h${colIdx}`}
                      scope="col"
                      className={`px-3.5 py-2.5 font-semibold whitespace-nowrap ${ALIGN_CLASS[block.alignments[colIdx] ?? 'left']}`}
                    >
                      {renderInlineNodes(
                        headerCells,
                        citationMap,
                        activeSourceNumber,
                        onSelectCitation,
                        getExcerptPanelId,
                        `${key}-h${colIdx}`,
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {block.rows.map((row, rowIdx) => (
                  <tr
                    key={`${key}-r${rowIdx}`}
                    className="transition-colors hover:bg-parchment/55"
                  >
                    {row.map((cell, colIdx) => (
                      <td
                        key={`${key}-r${rowIdx}-c${colIdx}`}
                        className={`px-3.5 py-2.5 align-top text-ink-secondary ${ALIGN_CLASS[block.alignments[colIdx] ?? 'left']}`}
                      >
                        {renderInlineNodes(
                          cell,
                          citationMap,
                          activeSourceNumber,
                          onSelectCitation,
                          getExcerptPanelId,
                          `${key}-r${rowIdx}-c${colIdx}`,
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );

      case 'hr':
        return <hr key={key} className="my-4 border-border/80" />;

      default:
        return null;
    }
  });
}

/** Render a Gemini assistant response with safe Markdown formatting and interactive inline citations. */
export const MarkdownMessage = memo(function MarkdownMessage({
  content,
  citations,
  activeSourceNumber = null,
  onSelectCitation,
  getExcerptPanelId,
}: MarkdownMessageProps) {
  const safeContent = typeof content === 'string' ? content : '';

  const blocks = useMemo(() => parseMarkdown(safeContent), [safeContent]);

  const citationMap = useMemo(() => {
    const normalized = normalizeCitations(citations);
    const map = new Map<number, CitationRecord>();
    for (const citation of normalized) {
      if (!map.has(citation.source_number)) {
        map.set(citation.source_number, citation);
      }
    }
    return map;
  }, [citations]);

  return (
    <div className="space-y-3 text-ink">
      {renderBlockNodes(
        blocks,
        citationMap,
        activeSourceNumber,
        onSelectCitation,
        getExcerptPanelId,
        'md',
      )}
    </div>
  );
});
