import { describe, expect, it } from 'vitest';
import { MAX_MARKDOWN_DEPTH, parseInline, parseMarkdown, sanitizeUrl } from '../markdown';

describe('sanitizeUrl', () => {
  it('allows https, http, and mailto URLs including queries and fragments', () => {
    expect(sanitizeUrl('https://example.com/docs?v=2&tab=sec#keys')).toBe(
      'https://example.com/docs?v=2&tab=sec#keys',
    );
    expect(sanitizeUrl('http://example.com')).toBe('http://example.com/');
    expect(sanitizeUrl('mailto:team@example.com?subject=Policy')).toBe(
      'mailto:team@example.com?subject=Policy',
    );
    expect(sanitizeUrl('https://example.com/a%20b')).toBe('https://example.com/a%20b');
  });

  it('rejects javascript, data, vbscript, file, protocol-relative, control chars, and encoded schemes', () => {
    const blocked = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'java\rscript:alert(1)',
      'javascript\0:alert(1)',
      'DATA:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      '//evil.example/path',
      '/relative/path',
      '%6aavascript:alert(1)',
      '&#106;avascript:alert(1)',
      'not a url',
      '',
    ];
    for (const url of blocked) {
      expect(sanitizeUrl(url), `expected blocked: ${JSON.stringify(url)}`).toBeNull();
    }
  });

  it('safely handles quotes, angle brackets, and non-string runtime values', () => {
    const withQuotes = sanitizeUrl('https://example.com/"><script>alert(1)</script>');
    expect(withQuotes).not.toBeNull();
    expect(withQuotes).not.toContain('<script>');
    expect(sanitizeUrl(null as unknown as string)).toBeNull();
    expect(sanitizeUrl(undefined as unknown as string)).toBeNull();
  });
});

describe('parseInline — citations', () => {
  it('splits valid single, grouped, verbose, and range citations', () => {
    expect(parseInline('AES-256 uses a 256-bit key [Source 3].')).toEqual([
      { type: 'text', value: 'AES-256 uses a 256-bit key ' },
      { type: 'citation', sourceNumber: 3, raw: '[Source 3]' },
      { type: 'text', value: '.' },
    ]);

    expect(
      parseInline('Daily [Source 3, 5].')
        .filter((n) => n.type === 'citation')
        .map((n) => n.sourceNumber),
    ).toEqual([3, 5]);

    expect(
      parseInline('Details [Source 1, Source 2] and [Sources 4 and 6].')
        .filter((n) => n.type === 'citation')
        .map((n) => n.sourceNumber),
    ).toEqual([1, 2, 4, 6]);

    expect(
      parseInline('Range [Source 1–3] and [Source 4-5].')
        .filter((n) => n.type === 'citation')
        .map((n) => n.sourceNumber),
    ).toEqual([1, 2, 3, 4, 5]);

    // Deduplicates repeated source inside one bracket group.
    expect(
      parseInline('Repeated [Source 2, 2].')
        .filter((n) => n.type === 'citation')
        .map((n) => n.sourceNumber),
    ).toEqual([2]);

    // Multiple citation groups in one paragraph remain intact.
    expect(
      parseInline('First [Source 1]; second [Source 2] and **bold [Source 3]**!')
        .length,
    ).toBeGreaterThanOrEqual(4);
  });

  it('preserves invalid citation brackets verbatim instead of silently dropping numbers', () => {
    const invalidCases = [
      '[Source 0]',
      '[Source -1]',
      '[Source 1.5]',
      '[Source 1, 0]',
      '[Source 1–20]',
      '[Source 5–2]',
      '[Source 999999999999999999999]',
      '[TBD]',
      '[Source notes]',
    ];
    for (const raw of invalidCases) {
      const nodes = parseInline(`See ${raw}.`);
      expect(
        nodes.some((n) => n.type === 'citation'),
        `should not parse citation: ${raw}`,
      ).toBe(false);
      const flattened = nodes
        .map((n) => (n.type === 'text' ? n.value : ''))
        .join('');
      expect(flattened).toBe(`See ${raw}.`);
    }
  });
});

describe('parseInline — emphasis, code, escapes, and links', () => {
  it('handles inline code inside bold/italic without closing outer delimiters early', () => {
    const nodes = parseInline('**Use `a**b` for power**');
    expect(nodes).toEqual([
      {
        type: 'strong',
        children: [
          { type: 'text', value: 'Use ' },
          { type: 'code', value: 'a**b' },
          { type: 'text', value: ' for power' },
        ],
      },
    ]);
  });

  it('does not let single * split an unmatched **', () => {
    const nodes = parseInline('*italic **unclosed*');
    expect(nodes).toEqual([
      {
        type: 'em',
        children: [{ type: 'text', value: 'italic **unclosed' }],
      },
    ]);
  });

  it('handles unclosed bold, italic, and strikethrough gracefully', () => {
    expect(parseInline('**unclosed bold')).toEqual([
      { type: 'text', value: '**unclosed bold' },
    ]);
    expect(parseInline('*unclosed italic')).toEqual([
      { type: 'text', value: '*unclosed italic' },
    ]);
    expect(parseInline('~~unclosed strike')).toEqual([
      { type: 'text', value: '~~unclosed strike' },
    ]);
  });

  it('preserves escaped delimiters and avoids italicizing snake_case identifiers', () => {
    expect(parseInline('\\*not italic\\* and snake_case_name')).toEqual([
      { type: 'text', value: '*not italic* and snake_case_name' },
    ]);
  });

  it('matches exact backtick counts for inline code spans', () => {
    const nodes = parseInline('Use ``a `b` c`` and `foo ``bar`` baz` literals');
    const codeValues = nodes
      .filter((n): n is Extract<typeof n, { type: 'code' }> => n.type === 'code')
      .map((n) => n.value);
    expect(codeValues).toEqual(['a `b` c', 'foo ``bar`` baz']);
  });

  it('parses links with titles, escaped closing brackets, code labels, and balanced parens', () => {
    expect(parseInline('[Docs](https://example.com "Documentation").')).toEqual([
      {
        type: 'link',
        label: [{ type: 'text', value: 'Docs' }],
        href: 'https://example.com/',
      },
      { type: 'text', value: '.' },
    ]);

    expect(parseInline('[foo \\] bar](https://example.com)')).toEqual([
      {
        type: 'link',
        label: [{ type: 'text', value: 'foo ] bar' }],
        href: 'https://example.com/',
      },
    ]);

    expect(parseInline('[`a[0]`](https://example.com)')).toEqual([
      {
        type: 'link',
        label: [{ type: 'code', value: 'a[0]' }],
        href: 'https://example.com/',
      },
    ]);

    expect(parseInline('[AES](https://en.wikipedia.org/wiki/AES_(cipher))')).toEqual([
      {
        type: 'link',
        label: [{ type: 'text', value: 'AES' }],
        href: 'https://en.wikipedia.org/wiki/AES_(cipher)',
      },
    ]);
  });

  it('blocks unsafe links with balanced parens and quoted parens cleanly', () => {
    const nodes = parseInline(
      '[Bad1](javascript:alert(1)) and [Bad2](javascript:alert(")")) ok',
    );
    expect(nodes.some((n) => n.type === 'link')).toBe(false);
    const text = nodes.map((n) => (n.type === 'text' ? n.value : '')).join('');
    expect(text).toBe('Bad1 and Bad2 ok');
  });

  it('terminates quickly on pathological repeated unclosed delimiters', () => {
    const input = `${'** '.repeat(1500)}end`;
    const started = Date.now();
    const nodes = parseInline(input);
    expect(Date.now() - started).toBeLessThan(250);
    expect(nodes.length).toBeGreaterThan(0);
  });
});

describe('parseMarkdown — headings, fences, lists, tables, and safety', () => {
  it('preserves trailing # in headings unless preceded by whitespace and drops empty headings', () => {
    const blocks = parseMarkdown('# C#\n\n## Title ##\n\n###   \n\n## ###');
    expect(blocks).toEqual([
      { type: 'heading', depth: 1, children: [{ type: 'text', value: 'C#' }] },
      { type: 'heading', depth: 2, children: [{ type: 'text', value: 'Title' }] },
    ]);
  });

  it('supports fenced code closing >= opening length, tilde fences, unclosed fences, and literal Markdown', () => {
    const blocks = parseMarkdown(
      [
        '```yaml',
        '# not a heading',
        '**not bold**',
        '````',
        '',
        '````md',
        '```',
        'still inside',
        '````',
        '',
        '~~~python',
        'def f():',
        '    return 1',
        '~~~',
        '',
        '```txt',
        'unclosed line',
      ].join('\n'),
    );
    expect(blocks).toHaveLength(4);
    expect(blocks[0]).toEqual({
      type: 'code',
      language: 'yaml',
      value: '# not a heading\n**not bold**',
    });
    expect(blocks[1]).toEqual({
      type: 'code',
      language: 'md',
      value: '```\nstill inside',
    });
    expect(blocks[2]).toEqual({
      type: 'code',
      language: 'python',
      value: 'def f():\n    return 1',
    });
    expect(blocks[3]).toEqual({
      type: 'code',
      language: 'txt',
      value: 'unclosed line',
    });
  });

  it('dedents nested fenced YAML and Python code blocks inside lists while preserving code indentation', () => {
    const md = [
      '- Step 1',
      '  ```yaml',
      '  security:',
      '    algorithm: AES-256',
      '  ```',
      '- Step 2',
      '  1. Substep',
      '     ```python',
      '     def rotate():',
      '         return 90',
      '     ```',
    ].join('\n');

    const blocks = parseMarkdown(md);
    expect(blocks).toHaveLength(1);
    const list = blocks[0];
    expect(list.type).toBe('list');
    if (list.type === 'list') {
      expect(list.items[0].children[0]).toEqual({
        type: 'code',
        language: 'yaml',
        value: 'security:\n  algorithm: AES-256',
      });
      const nestedOrdered = list.items[1].children[0];
      expect(nestedOrdered.type).toBe('list');
      if (nestedOrdered.type === 'list') {
        expect(nestedOrdered.ordered).toBe(true);
        expect(nestedOrdered.items[0].children[0]).toEqual({
          type: 'code',
          language: 'python',
          value: 'def rotate():\n    return 90',
        });
      }
    }
  });

  it('handles 3+ levels of nested mixed lists, empty items, skipped indents, and trailing paragraphs', () => {
    const md = [
      '-   ',
      '- Level 1',
      '  1. Level 2 ordered',
      '     - Level 3 unordered',
      '    - Skipped indent sibling',
      '',
      'Paragraph after list.',
    ].join('\n');

    const blocks = parseMarkdown(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[1]).toEqual({
      type: 'paragraph',
      children: [{ type: 'text', value: 'Paragraph after list.' }],
    });
    const outer = blocks[0];
    expect(outer.type).toBe('list');
    if (outer.type === 'list') {
      // Empty `-   ` item omitted.
      expect(outer.items).toHaveLength(1);
      const lvl2 = outer.items[0].children[0];
      expect(lvl2.type).toBe('list');
      if (lvl2.type === 'list') {
        expect(lvl2.ordered).toBe(true);
        expect(lvl2.items[0].children[0].type).toBe('list');
      }
    }
  });

  it('does not mis-parse prose with | followed by --- as a table', () => {
    const blocks = parseMarkdown('Option A | Option B\n---');
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'hr']);
  });

  it('parses GFM single-dash separators, preserves extra row cells, handles escaped and code pipes', () => {
    const md = [
      '| Key | Value |',
      '| - | -: |',
      '| `a | b` | c \\| d | extra_cell |',
      '| only_one |',
    ].join('\n');

    const blocks = parseMarkdown(md);
    expect(blocks).toHaveLength(1);
    const table = blocks[0];
    expect(table.type).toBe('table');
    if (table.type === 'table') {
      expect(table.headers).toHaveLength(3);
      expect(table.alignments).toEqual(['left', 'right', 'left']);
      expect(table.rows[0][0]).toEqual([{ type: 'code', value: 'a | b' }]);
      expect(table.rows[0][1]).toEqual([{ type: 'text', value: 'c | d' }]);
      expect(table.rows[0][2]).toEqual([{ type: 'text', value: 'extra_cell' }]);
      expect(table.rows[1][1]).toEqual([]);
      expect(table.rows[1][2]).toEqual([]);
    }
  });

  it('caps recursion depth cleanly for deeply nested blockquotes and lists', () => {
    const deepQuotes = `${'> '.repeat(MAX_MARKDOWN_DEPTH + 20)}deep text`;
    expect(() => parseMarkdown(deepQuotes)).not.toThrow();

    const deepList = Array.from(
      { length: MAX_MARKDOWN_DEPTH + 20 },
      (_, idx) => `${'  '.repeat(idx)}- item ${idx}`,
    ).join('\n');
    expect(() => parseMarkdown(deepList)).not.toThrow();

    const deepBold = `${'**'.repeat(MAX_MARKDOWN_DEPTH + 20)}x${'**'.repeat(MAX_MARKDOWN_DEPTH + 20)}`;
    expect(() => parseInline(deepBold)).not.toThrow();
  });

  it('keeps raw HTML escaped and handles null/undefined runtime input safely', () => {
    expect(parseMarkdown('<script>alert("xss")</script>')).toEqual([
      {
        type: 'paragraph',
        children: [{ type: 'text', value: '<script>alert("xss")</script>' }],
      },
    ]);
    expect(parseMarkdown(null as unknown as string)).toEqual([]);
    expect(parseMarkdown(undefined as unknown as string)).toEqual([]);
  });
});
