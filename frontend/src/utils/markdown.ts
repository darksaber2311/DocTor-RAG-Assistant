/**
 * Zero-dependency, XSS-safe Markdown block & inline parser tailored for
 * DocTor assistant responses (headings, paragraphs, nested ordered/unordered
 * lists, GFM tables, blockquotes, fenced code blocks, horizontal rules,
 * inline formatting, safe links, and inline [Source N] citations).
 *
 * Security & safety guarantees:
 *   - Produces plain AST nodes rendered via React text elements (no HTML injection).
 *   - Validates link URLs strictly to http:, https:, and mailto: schemes.
 *   - Enforces a maximum recursion depth (MAX_MARKDOWN_DEPTH) so deeply nested
 *     input degrades safely to plain text instead of overflowing the call stack.
 *   - Handles null/undefined/non-string runtime inputs safely.
 */

export const MAX_MARKDOWN_DEPTH = 32;
const MAX_CITATION_RANGE_SPAN = 10;

export type TableAlign = 'left' | 'center' | 'right';

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'code'; value: string }
  | { type: 'strike'; children: InlineNode[] }
  | { type: 'link'; label: InlineNode[]; href: string }
  | { type: 'citation'; sourceNumber: number; raw: string }
  | { type: 'break' };

export interface ListItemNode {
  content: InlineNode[];
  children: BlockNode[];
}

export type BlockNode =
  | { type: 'heading'; depth: 1 | 2 | 3 | 4 | 5 | 6; children: InlineNode[] }
  | { type: 'paragraph'; children: InlineNode[] }
  | { type: 'code'; language?: string; value: string }
  | { type: 'blockquote'; children: BlockNode[] }
  | { type: 'list'; ordered: boolean; start: number; items: ListItemNode[] }
  | {
      type: 'table';
      alignments: TableAlign[];
      headers: InlineNode[][];
      rows: InlineNode[][][];
    }
  | { type: 'hr' };

/** Allow only http:, https:, and mailto: URLs; reject javascript:, data:, vbscript:, file:, etc. */
export function sanitizeUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // Block protocol-relative URLs and ASCII control characters (including tab/CR/LF/NUL obfuscation).
  if (trimmed.startsWith('//') || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    ) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Extract individual source numbers from a citation bracket body such as:
 *   "Source 3" -> [3]
 *   "Source 3, 5" -> [3, 5]
 *   "Source 1, Source 2" -> [1, 2]
 *   "Sources 2 and 4" -> [2, 4]
 *   "Source 1-3" -> [1, 2, 3]
 *
 * All-or-nothing validation: if ANY number or range in the citation group is
 * invalid (0, negative, decimal, non-safe integer, reversed range, or range
 * span > MAX_CITATION_RANGE_SPAN), returns null so the original bracketed text
 * is preserved verbatim without silently dropping numbers.
 */
function parseCitationNumbers(body: string): number[] | null {
  const normalized = body.trim();
  if (!/^Sources?\s+/i.test(normalized)) {
    return null;
  }
  const rest = normalized.replace(/^Sources?\s+/i, '');
  const tokenPattern =
    /^(?:Sources?\s+)?\d+(?:\s*[-–]\s*\d+)?(?:\s*(?:,|;|\/|\band\b|&)\s*(?:Sources?\s+)?\d+(?:\s*[-–]\s*\d+)?)*$/i;
  if (!tokenPattern.test(rest)) {
    return null;
  }

  const numbers: number[] = [];
  const seen = new Set<number>();
  const partPattern = /(\d+)(?:\s*[-–]\s*(\d+))?/g;
  let match: RegExpExecArray | null = partPattern.exec(rest);

  while (match !== null) {
    const start = Number.parseInt(match[1], 10);
    const hasEnd = match[2] !== undefined;
    const end = hasEnd ? Number.parseInt(match[2], 10) : start;

    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start <= 0 ||
      end <= 0 ||
      end < start ||
      end - start > MAX_CITATION_RANGE_SPAN
    ) {
      return null;
    }

    for (let n = start; n <= end; n += 1) {
      if (!seen.has(n)) {
        seen.add(n);
        numbers.push(n);
      }
    }

    match = partPattern.exec(rest);
  }

  return numbers.length > 0 ? numbers : null;
}

/** Find matching closing run of exact length `tickLen`, starting at `fromIndex`. */
function findMatchingBacktickRun(
  text: string,
  fromIndex: number,
  tickLen: number,
): number {
  let idx = fromIndex;
  while (idx < text.length) {
    if (text[idx] === '`') {
      let runLen = 1;
      while (text[idx + runLen] === '`') runLen += 1;
      if (runLen === tickLen) {
        return idx;
      }
      idx += runLen;
      continue;
    }
    idx += 1;
  }
  return -1;
}

/**
 * Find the matching closing delimiter for emphasis/strikethrough markers while
 * skipping escaped characters, inline code spans, and (for single `*`/`_`)
 * double-delimiter spans so an unmatched `**` is never partially consumed.
 */
function findClosingDelimiter(
  text: string,
  startIndex: number,
  delimiter: string,
  unmatchedTickLengths: Set<number>,
): number {
  let index = startIndex;
  while (index <= text.length - delimiter.length) {
    const ch = text[index];

    // Skip escaped characters.
    if (ch === '\\' && index + 1 < text.length) {
      index += 2;
      continue;
    }

    // Skip inline code spans so delimiters inside backticks do not close outer formatting.
    if (ch === '`') {
      let tickLen = 1;
      while (text[index + tickLen] === '`') tickLen += 1;
      if (!unmatchedTickLengths.has(tickLen)) {
        const closeCode = findMatchingBacktickRun(text, index + tickLen, tickLen);
        if (closeCode !== -1) {
          index = closeCode + tickLen;
          continue;
        }
        unmatchedTickLengths.add(tickLen);
      }
      index += tickLen;
      continue;
    }

    // For single "*" / "_", skip double "**" / "__" runs cleanly rather than splitting them.
    if ((delimiter === '*' || delimiter === '_') && text.startsWith(delimiter + delimiter, index)) {
      const doubleDelim = delimiter + delimiter;
      const doubleClose = findClosingDelimiter(
        text,
        index + 2,
        doubleDelim,
        unmatchedTickLengths,
      );
      if (doubleClose !== -1) {
        index = doubleClose + 2;
        continue;
      }
      // Consume the full run of the same character so an unclosed `**` is never half-matched.
      let runLen = 2;
      while (text[index + runLen] === delimiter) runLen += 1;
      index += runLen;
      continue;
    }

    if (text.startsWith(delimiter, index) && index > startIndex) {
      // Do not close at a delimiter preceded by whitespace.
      if (!/\s/.test(text[index - 1])) {
        // For `_`, require a word boundary after closing delimiter.
        if (delimiter === '_') {
          const after = text[index + 1] ?? '';
          if (/[a-zA-Z0-9]/.test(after)) {
            index += 1;
            continue;
          }
        }
        return index;
      }
    }

    index += 1;
  }
  return -1;
}

/**
 * Find closing `]` matching `[` at `openIndex`, skipping escaped characters,
 * inline code spans, and nested brackets.
 */
function findClosingBracket(
  text: string,
  openIndex: number,
  unmatchedTickLengths: Set<number>,
): number {
  let depth = 1;
  let i = openIndex + 1;

  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === '`') {
      let tickLen = 1;
      while (text[i + tickLen] === '`') tickLen += 1;
      if (!unmatchedTickLengths.has(tickLen)) {
        const closeCode = findMatchingBacktickRun(text, i + tickLen, tickLen);
        if (closeCode !== -1) {
          i = closeCode + tickLen;
          continue;
        }
        unmatchedTickLengths.add(tickLen);
      }
      i += tickLen;
      continue;
    }
    if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }

  return -1;
}

/**
 * Find closing `)` matching `(` at `openIndex`, respecting escapes, balanced
 * parentheses, and optional quoted link titles (e.g. `"Documentation"`).
 */
function findClosingParen(text: string, openIndex: number): number {
  let depth = 1;
  let i = openIndex + 1;
  let activeQuote: '"' | "'" | null = null;

  while (i < text.length && depth > 0) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (activeQuote) {
      if (ch === activeQuote) activeQuote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || (ch === "'" && i > openIndex + 1 && /\s/.test(text[i - 1]))) {
      activeQuote = ch;
      i += 1;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }

  return -1;
}

/** Strip an optional Markdown link title (`"..."` or `'...'`) and angle brackets (`<...>`). */
function extractLinkTarget(rawDestination: string): string {
  const trimmed = rawDestination.trim();
  if (!trimmed) return '';

  // Angle-bracketed destination: <https://example.com> "Optional Title"
  if (trimmed.startsWith('<')) {
    const closeAngle = trimmed.indexOf('>');
    if (closeAngle !== -1) {
      const inside = trimmed.slice(1, closeAngle).trim();
      const after = trimmed.slice(closeAngle + 1).trim();
      if (!after || /^"[^"]*"$|^'[^']*'$/.test(after)) {
        return inside;
      }
    }
    return trimmed;
  }

  // Strip trailing optional title preceded by whitespace.
  const titleMatch = trimmed.match(/^(\S+?)\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')$/);
  if (titleMatch) {
    return titleMatch[1];
  }

  return trimmed;
}

/** Tokenize inline Markdown + [Source N] citations into InlineNode array. */
export function parseInline(text: string, depth = 0): InlineNode[] {
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }
  if (depth >= MAX_MARKDOWN_DEPTH) {
    return [{ type: 'text', value: text }];
  }

  const nodes: InlineNode[] = [];
  const unmatchedTickLengths = new Set<number>();
  const unmatchedDelimiters = new Set<string>();
  let buffer = '';
  let i = 0;

  const flushBuffer = () => {
    if (buffer) {
      nodes.push({ type: 'text', value: buffer });
      buffer = '';
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Escaped character
    if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!~|]/.test(text[i + 1])) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }

    // Line break
    if (ch === '\n') {
      flushBuffer();
      nodes.push({ type: 'break' });
      i += 1;
      continue;
    }

    // Inline code span (exact backtick count matching)
    if (ch === '`') {
      let tickLen = 1;
      while (text[i + tickLen] === '`') tickLen += 1;
      if (!unmatchedTickLengths.has(tickLen)) {
        const closeIndex = findMatchingBacktickRun(text, i + tickLen, tickLen);
        if (closeIndex !== -1) {
          flushBuffer();
          const rawCode = text.slice(i + tickLen, closeIndex);
          const trimmedCode =
            rawCode.length >= 2 &&
            rawCode.startsWith(' ') &&
            rawCode.endsWith(' ') &&
            rawCode.trim().length > 0
              ? rawCode.slice(1, -1)
              : rawCode;
          nodes.push({ type: 'code', value: trimmedCode });
          i = closeIndex + tickLen;
          continue;
        }
        unmatchedTickLengths.add(tickLen);
      }
      buffer += '`'.repeat(tickLen);
      i += tickLen;
      continue;
    }

    // Bracketed citation ([Source 3], [Source 3, 5], ...) or Markdown link ([label](url "title"))
    if (ch === '[') {
      const closeBracket = findClosingBracket(text, i, unmatchedTickLengths);
      if (closeBracket !== -1) {
        const inner = text.slice(i + 1, closeBracket);

        // Link: [label](url "optional title")
        if (text[closeBracket + 1] === '(') {
          const closeParen = findClosingParen(text, closeBracket + 1);
          if (closeParen !== -1) {
            const rawDestination = text.slice(closeBracket + 2, closeParen);
            const target = extractLinkTarget(rawDestination);
            const safeHref = sanitizeUrl(target);
            flushBuffer();
            if (safeHref) {
              nodes.push({
                type: 'link',
                label: parseInline(inner, depth + 1),
                href: safeHref,
              });
            } else {
              // Unsafe or malformed link: render label safely as plain text.
              nodes.push({ type: 'text', value: inner });
            }
            i = closeParen + 1;
            continue;
          }
        }

        // Inline citation: [Source 3], [Source 3, 5], [Sources 1 and 2], [Source 1–3], etc.
        const citationNumbers = parseCitationNumbers(inner);
        if (citationNumbers) {
          flushBuffer();
          const raw = text.slice(i, closeBracket + 1);
          for (const sourceNumber of citationNumbers) {
            nodes.push({ type: 'citation', sourceNumber, raw });
          }
          i = closeBracket + 1;
          continue;
        }
      }
    }

    // Bold + italic (***text***)
    if (
      text.startsWith('***', i) &&
      text[i + 3] &&
      !/\s/.test(text[i + 3]) &&
      !unmatchedDelimiters.has('***')
    ) {
      const closeIndex = findClosingDelimiter(text, i + 3, '***', unmatchedTickLengths);
      if (closeIndex !== -1) {
        flushBuffer();
        nodes.push({
          type: 'strong',
          children: [
            {
              type: 'em',
              children: parseInline(text.slice(i + 3, closeIndex), depth + 1),
            },
          ],
        });
        i = closeIndex + 3;
        continue;
      }
      unmatchedDelimiters.add('***');
    }

    // Bold (**text** or __text__)
    if (
      (text.startsWith('**', i) || text.startsWith('__', i)) &&
      text[i + 2] &&
      !/\s/.test(text[i + 2])
    ) {
      const delim = text.slice(i, i + 2);
      if (!unmatchedDelimiters.has(delim)) {
        const closeIndex = findClosingDelimiter(text, i + 2, delim, unmatchedTickLengths);
        if (closeIndex !== -1) {
          flushBuffer();
          nodes.push({
            type: 'strong',
            children: parseInline(text.slice(i + 2, closeIndex), depth + 1),
          });
          i = closeIndex + 2;
          continue;
        }
        unmatchedDelimiters.add(delim);
      }
    }

    // Strikethrough (~~text~~)
    if (
      text.startsWith('~~', i) &&
      text[i + 2] &&
      !/\s/.test(text[i + 2]) &&
      !unmatchedDelimiters.has('~~')
    ) {
      const closeIndex = findClosingDelimiter(text, i + 2, '~~', unmatchedTickLengths);
      if (closeIndex !== -1) {
        flushBuffer();
        nodes.push({
          type: 'strike',
          children: parseInline(text.slice(i + 2, closeIndex), depth + 1),
        });
        i = closeIndex + 2;
        continue;
      }
      unmatchedDelimiters.add('~~');
    }

    // Italic (*text* or _text_) — do not split the start of a ** / __ run.
    if (
      (ch === '*' || ch === '_') &&
      text[i + 1] &&
      text[i + 1] !== ch &&
      !/\s/.test(text[i + 1]) &&
      !unmatchedDelimiters.has(ch)
    ) {
      // Avoid italicizing mid-word underscores (e.g. snake_case_identifier)
      const prevChar = i > 0 ? text[i - 1] : '';
      const isWordBoundary = ch === '*' || !/[a-zA-Z0-9]/.test(prevChar);
      if (isWordBoundary) {
        const closeIndex = findClosingDelimiter(text, i + 1, ch, unmatchedTickLengths);
        if (closeIndex !== -1) {
          flushBuffer();
          nodes.push({
            type: 'em',
            children: parseInline(text.slice(i + 1, closeIndex), depth + 1),
          });
          i = closeIndex + 1;
          continue;
        }
        unmatchedDelimiters.add(ch);
      }
    }

    buffer += ch;
    i += 1;
  }

  flushBuffer();
  return nodes;
}

function measureIndent(line: string): number {
  let width = 0;
  for (const ch of line) {
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += 2;
    else break;
  }
  return width;
}

/** Remove up to `columns` visual indent spaces (tab = 2) from a single line. */
function stripIndent(line: string, columns: number): string {
  let removed = 0;
  let idx = 0;
  while (idx < line.length && removed < columns) {
    if (line[idx] === ' ') {
      removed += 1;
      idx += 1;
    } else if (line[idx] === '\t') {
      removed += 2;
      idx += 1;
    } else {
      break;
    }
  }
  return line.slice(idx);
}

/** Dedent child block lines by their common minimum indentation (preserving internal code indent). */
function dedentLines(lines: string[], maxDrop?: number): string[] {
  let minIndent = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    if (line.trim().length === 0) continue;
    minIndent = Math.min(minIndent, measureIndent(line));
  }
  if (!Number.isFinite(minIndent) || minIndent <= 0) {
    return lines;
  }
  const drop = maxDrop !== undefined ? Math.min(minIndent, maxDrop) : minIndent;
  return lines.map((line) => (line.trim().length === 0 ? '' : stripIndent(line, drop)));
}

const HEADING_RE = /^(#{1,6})(?:\s+(.*))?$/;
const HR_RE = /^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/;
const FENCE_OPEN_RE = /^(`{3,}|~{3,})([a-zA-Z0-9_+-]*)\s*$/;
const BLOCKQUOTE_RE = /^\s*>\s?(.*)$/;
const UNORDERED_ITEM_RE = /^(\s*)([-*+])(?:\s+(.*)|\s*)$/;
const ORDERED_ITEM_RE = /^(\s*)(\d+)[.)](?:\s+(.*)|\s*)$/;
const TABLE_SEP_CELL_RE = /^:?-{1,}:?$/;

function isClosingFence(trimmedLine: string, markerChar: string, markerLen: number): boolean {
  let run = 0;
  while (trimmedLine[run] === markerChar) run += 1;
  return run >= markerLen && trimmedLine.slice(run).trim() === '';
}

function isTrailingPipeEscaped(line: string): boolean {
  let backslashes = 0;
  for (let i = line.length - 2; i >= 0 && line[i] === '\\'; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

/** Check whether a line contains an unescaped pipe outside inline code spans. */
function hasUnescapedPipeOutsideCode(line: string): boolean {
  let i = 0;
  while (i < line.length) {
    if (line[i] === '\\' && i + 1 < line.length) {
      i += 2;
      continue;
    }
    if (line[i] === '`') {
      let tickLen = 1;
      while (line[i + tickLen] === '`') tickLen += 1;
      const closeCode = findMatchingBacktickRun(line, i + tickLen, tickLen);
      if (closeCode !== -1) {
        i = closeCode + tickLen;
        continue;
      }
      i += tickLen;
      continue;
    }
    if (line[i] === '|') {
      return true;
    }
    i += 1;
  }
  return false;
}

/** Split a GFM table row respecting escaped pipes (`\|`) and pipes inside inline code spans. */
function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|') && !isTrailingPipeEscaped(trimmed)) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let current = '';
  let i = 0;

  while (i < trimmed.length) {
    const ch = trimmed[i];

    // Escaped pipe renders as literal `|`.
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 2;
      continue;
    }

    // Preserve pipes inside inline code spans verbatim.
    if (ch === '`') {
      let tickLen = 1;
      while (trimmed[i + tickLen] === '`') tickLen += 1;
      const closeCode = findMatchingBacktickRun(trimmed, i + tickLen, tickLen);
      if (closeCode !== -1) {
        current += trimmed.slice(i, closeCode + tickLen);
        i = closeCode + tickLen;
        continue;
      }
      current += trimmed.slice(i, i + tickLen);
      i += tickLen;
      continue;
    }

    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(headerLine: string, separatorLine: string): TableAlign[] | null {
  if (!hasUnescapedPipeOutsideCode(headerLine)) return null;

  const headerCells = splitTableRow(headerLine);
  const sepTrimmed = separatorLine.trim();

  // Require pipes in the separator when the header has multiple columns or explicit pipes
  // so prose like "Option A | Option B" followed by "---" is never mis-parsed as a table.
  const sepHasPipe = hasUnescapedPipeOutsideCode(sepTrimmed);
  if (!sepHasPipe) {
    // Allow a single-column table only if the header itself starts and ends with pipes (e.g. `| Col |\n| --- |` has pipe anyway).
    return null;
  }

  const sepCells = splitTableRow(separatorLine);
  if (sepCells.length === 0 || sepCells.length !== headerCells.length) {
    return null;
  }

  const alignments: TableAlign[] = [];
  for (const cell of sepCells) {
    if (!TABLE_SEP_CELL_RE.test(cell)) return null;
    if (cell.startsWith(':') && cell.endsWith(':')) alignments.push('center');
    else if (cell.endsWith(':')) alignments.push('right');
    else alignments.push('left');
  }
  return alignments;
}

function isListLine(line: string): boolean {
  return UNORDERED_ITEM_RE.test(line) || ORDERED_ITEM_RE.test(line);
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index];
  const trimmed = line.trim();
  if (FENCE_OPEN_RE.test(trimmed)) return true;
  if (HEADING_RE.test(trimmed)) return true;
  if (HR_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (isListLine(line)) return true;
  if (
    index + 1 < lines.length &&
    parseTableAlignments(line, lines[index + 1]) !== null
  ) {
    return true;
  }
  return false;
}

function parseList(
  lines: string[],
  startIndex: number,
  baseIndent: number,
  ordered: boolean,
  depth: number,
): { node: BlockNode | null; nextIndex: number } {
  const items: ListItemNode[] = [];
  let i = startIndex;
  let listStart = 1;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      // Allow blank lines between sibling items at the same indent level.
      let lookahead = i + 1;
      while (lookahead < lines.length && !lines[lookahead].trim()) lookahead += 1;
      if (lookahead < lines.length) {
        const nextLine = lines[lookahead];
        const nextIndent = measureIndent(nextLine);
        const sameListMatch = ordered
          ? ORDERED_ITEM_RE.test(nextLine)
          : UNORDERED_ITEM_RE.test(nextLine);
        if (nextIndent === baseIndent && sameListMatch) {
          i = lookahead;
          continue;
        }
      }
      break;
    }

    const match = ordered ? line.match(ORDERED_ITEM_RE) : line.match(UNORDERED_ITEM_RE);
    const indent = measureIndent(line);

    if (!match || indent !== baseIndent) {
      break;
    }

    if (items.length === 0 && ordered) {
      const parsedStart = Number.parseInt(match[2], 10);
      listStart = Number.isSafeInteger(parsedStart) && parsedStart > 0 ? parsedStart : 1;
    }

    const firstContent = (match[3] ?? '').trim();
    const textLines: string[] = firstContent ? [firstContent] : [];
    const childLines: string[] = [];
    i += 1;

    while (i < lines.length) {
      const subLine = lines[i];

      if (!subLine.trim()) {
        // Peek ahead: keep blank lines only if indented continuation follows.
        let peek = i + 1;
        while (peek < lines.length && !lines[peek].trim()) peek += 1;
        if (peek < lines.length && measureIndent(lines[peek]) > baseIndent) {
          childLines.push('');
          i += 1;
          continue;
        }
        break;
      }

      const subIndent = measureIndent(subLine);
      if (subIndent > baseIndent) {
        const subTrimmed = subLine.trim();
        if (
          childLines.length === 0 &&
          textLines.length > 0 &&
          !isListLine(subLine) &&
          !FENCE_OPEN_RE.test(subTrimmed) &&
          !BLOCKQUOTE_RE.test(subLine) &&
          !HEADING_RE.test(subTrimmed) &&
          !HR_RE.test(subLine)
        ) {
          // Soft continuation line belonging to the current item text.
          textLines.push(subTrimmed);
        } else {
          childLines.push(subLine);
        }
        i += 1;
        continue;
      }

      // Stop on sibling item, lower-indent line, or new top-level block.
      if (isListLine(subLine) || isBlockStart(lines, i)) {
        break;
      }

      // Unindented continuation line of the item.
      if (childLines.length === 0 && textLines.length > 0) {
        textLines.push(subLine.trim());
        i += 1;
        continue;
      }
      break;
    }

    // Actually dedent child block lines so nested code blocks preserve meaningful indentation.
    const dedented = childLines.length > 0 ? dedentLines(childLines) : [];
    const children = dedented.length > 0 ? parseBlocks(dedented.join('\n'), depth + 1) : [];
    const content = textLines.length > 0 ? parseInline(textLines.join('\n'), depth + 1) : [];

    // Omit completely empty leaf list items so the UI never renders hollow bullets.
    if (content.length > 0 || children.length > 0) {
      items.push({ content, children });
    }
  }

  return {
    node: items.length > 0 ? { type: 'list', ordered, start: listStart, items } : null,
    nextIndex: i,
  };
}

/** Parse a Markdown string into a safe BlockNode AST. */
export function parseMarkdown(markdown: string): BlockNode[] {
  if (typeof markdown !== 'string' || markdown.length === 0) {
    return [];
  }
  return parseBlocks(markdown.replace(/\r\n?/g, '\n'), 0);
}

function parseBlocks(source: string, depth: number): BlockNode[] {
  if (!source || !source.trim()) {
    return [];
  }
  if (depth >= MAX_MARKDOWN_DEPTH) {
    return [{ type: 'paragraph', children: [{ type: 'text', value: source }] }];
  }

  const lines = source.split('\n');
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block (closing fence must be >= opening marker length).
    const fenceMatch = trimmed.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      const markerChar = fenceMatch[1][0];
      const markerLen = fenceMatch[1].length;
      const language = fenceMatch[2] || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const closeLine = lines[i].trim();
        if (isClosingFence(closeLine, markerChar, markerLen)) {
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({ type: 'code', language, value: codeLines.join('\n') });
      continue;
    }

    // ATX Heading (# .. ######), stripping optional closing hashes per CommonMark whitespace rules.
    const headingMatch = trimmed.match(HEADING_RE);
    if (headingMatch) {
      const depthLevel = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      const rawText = (headingMatch[2] ?? '').trim();
      const cleanedText = rawText.replace(/(?:^|\s)#+$/, '').trim();
      if (cleanedText.length > 0) {
        blocks.push({
          type: 'heading',
          depth: depthLevel,
          children: parseInline(cleanedText, depth + 1),
        });
      }
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(rawLine)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // GFM Table (header row + separator row)
    if (i + 1 < lines.length) {
      const alignments = parseTableAlignments(rawLine, lines[i + 1]);
      if (alignments) {
        const rawHeaders = splitTableRow(rawLine);
        const rawRows: string[][] = [];
        i += 2;
        while (
          i < lines.length &&
          lines[i].trim() &&
          hasUnescapedPipeOutsideCode(lines[i]) &&
          !HR_RE.test(lines[i]) &&
          !FENCE_OPEN_RE.test(lines[i].trim())
        ) {
          rawRows.push(splitTableRow(lines[i]));
          i += 1;
        }

        // Preserve every cell from every row — never silently drop overflow columns.
        let colCount = Math.max(alignments.length, rawHeaders.length);
        for (const row of rawRows) {
          if (row.length > colCount) colCount = row.length;
        }

        const normalizedAlignments: TableAlign[] = Array.from(
          { length: colCount },
          (_, idx) => alignments[idx] ?? 'left',
        );
        const headers = Array.from({ length: colCount }, (_, idx) =>
          parseInline(rawHeaders[idx] ?? '', depth + 1),
        );
        const rows = rawRows.map((rawRow) =>
          Array.from({ length: colCount }, (_, idx) =>
            parseInline(rawRow[idx] ?? '', depth + 1),
          ),
        );

        blocks.push({
          type: 'table',
          alignments: normalizedAlignments,
          headers,
          rows,
        });
        continue;
      }
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(rawLine)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const match = lines[i].match(BLOCKQUOTE_RE);
        if (!match) break;
        quoteLines.push(match[1]);
        i += 1;
      }
      blocks.push({
        type: 'blockquote',
        children: parseBlocks(quoteLines.join('\n'), depth + 1),
      });
      continue;
    }

    // Ordered or unordered list (supports nesting)
    const unorderedMatch = rawLine.match(UNORDERED_ITEM_RE);
    const orderedMatch = rawLine.match(ORDERED_ITEM_RE);
    if (unorderedMatch || orderedMatch) {
      const indent = measureIndent(rawLine);
      const { node, nextIndex } = parseList(
        lines,
        i,
        indent,
        Boolean(orderedMatch),
        depth,
      );
      if (node) {
        blocks.push(node);
      }
      i = nextIndex;
      continue;
    }

    // Paragraph (consume until blank line or next block start)
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push({
      type: 'paragraph',
      children: parseInline(paraLines.join('\n'), depth + 1),
    });
  }

  return blocks;
}
