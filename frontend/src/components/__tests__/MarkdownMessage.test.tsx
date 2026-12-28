import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CitationRecord } from '../../types/api';
import {
  formatCitationPageRange,
  MarkdownMessage,
  normalizeCitations,
} from '../MarkdownMessage';

describe('normalizeCitations & formatCitationPageRange', () => {
  it('uses first-wins deduplication and discards malformed entries', () => {
    const raw: unknown = [
      null,
      'invalid',
      { source_number: 0, filename: 'zero.pdf' },
      { source_number: -2, filename: 'neg.pdf' },
      {
        source_number: 1,
        chunk_id: 'first-chunk',
        filename: 'first.pdf',
        page_start: 2,
        page_end: 3,
        distance: 0.25,
        text: 'First excerpt',
      },
      {
        source_number: 1,
        chunk_id: 'duplicate-chunk',
        filename: 'second.pdf',
        page_start: 9,
        page_end: 9,
        distance: 0.9,
        text: 'Duplicate excerpt',
      },
      {
        source_number: 2,
        chunk_id: undefined,
        filename: '',
        page_start: undefined,
        page_end: undefined,
        distance: undefined,
        text: null,
      },
    ];

    const normalized = normalizeCitations(raw);
    expect(normalized).toHaveLength(2);
    expect(normalized[0].filename).toBe('first.pdf');
    expect(normalized[1].filename).toBe('Unknown document');
    expect(normalized[1].page_start).toBeNull();
    expect(Number.isNaN(normalized[1].distance)).toBe(true);
    expect(formatCitationPageRange(normalized[0])).toBe('Pages 2–3');
    expect(formatCitationPageRange(normalized[1])).toBeNull();
    expect(formatCitationPageRange(undefined)).toBeNull();
    expect(normalizeCitations(null)).toEqual([]);
  });
});

describe('MarkdownMessage rendering', () => {
  it('renders semantic heading levels H1..H6 without collapsing H4-H6 to H5', () => {
    const html = renderToStaticMarkup(
      <MarkdownMessage content={'# H1\n## H2\n### H3\n#### H4\n##### H5\n###### H6'} />,
    );
    expect(html).toContain('<h2 ');
    expect(html).toContain('<h3 ');
    expect(html).toContain('<h4 ');
    expect(html).toContain('<h5 ');
    expect(html).toContain('<h6 ');
  });

  it('adds target=_blank rel=noopener noreferrer only on http/https links, not mailto', () => {
    const html = renderToStaticMarkup(
      <MarkdownMessage
        content="[Site](https://example.com) and [Email](mailto:hi@example.com) and [X](javascript:alert(1))"
      />,
    );
    expect(html).toContain('href="https://example.com/" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('href="mailto:hi@example.com"');
    expect(html).not.toContain('href="mailto:hi@example.com" target="_blank"');
    expect(html).not.toContain('javascript:');
  });

  it('wires aria-expanded and aria-controls for matched citations and keeps unmatched ones non-interactive', () => {
    const citations: CitationRecord[] = [
      {
        source_number: 1,
        chunk_id: 'c1',
        document_id: 'doc1',
        filename: 'first.pdf',
        chunk_index: 0,
        page_start: 4,
        page_end: 4,
        pages: [4],
        distance: 0.2,
        text: 'Excerpt 1',
      },
      {
        // Duplicate source_number must be ignored (first-wins)
        source_number: 1,
        chunk_id: 'c1-dup',
        document_id: 'doc-dup',
        filename: 'wrong-dup.pdf',
        chunk_index: 0,
        page_start: 99,
        page_end: 99,
        pages: [99],
        distance: 0.9,
        text: 'Wrong duplicate',
      },
    ];

    const html = renderToStaticMarkup(
      <MarkdownMessage
        content="Fact [Source 1] and missing [Source 9]."
        citations={citations}
        activeSourceNumber={1}
        onSelectCitation={() => {}}
        getExcerptPanelId={(n) => `panel-${n}`}
      />,
    );

    // Matched interactive citation uses first-wins metadata and aria-controls
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-controls="panel-1"');
    expect(html).toContain('first.pdf (Page 4)');
    expect(html).not.toContain('wrong-dup.pdf');
    // Unmatched source 9 renders as non-interactive span
    expect(html).toMatch(/<span[^>]*>Source 9<\/span>/);
  });

  it('safely renders null/undefined content and escaped HTML', () => {
    expect(
      renderToStaticMarkup(<MarkdownMessage content={null as unknown as string} />),
    ).toBe('<div class="space-y-3 text-ink"></div>');

    const html = renderToStaticMarkup(
      <MarkdownMessage content='<img src=x onerror="alert(1)">' />,
    );
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).not.toContain('<img ');
  });
});
