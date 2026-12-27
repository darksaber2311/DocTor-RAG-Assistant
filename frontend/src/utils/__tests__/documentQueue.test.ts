import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SavedDocumentsList } from '../../components/SavedDocumentsList';
import { validateSelectedFile } from '../../services/ingestService';
import type { StoredDocument } from '../../types/storage';
import {
  buildDocumentDetails,
  enqueuePendingFiles,
  getPendingFileKey,
  removePendingItem,
  toggleExpandedDocumentId,
  updatePendingItem,
} from '../documentQueue';

function makeFile(name: string, content: string, lastModified = 1000): File {
  return new File([content], name, { type: 'text/plain', lastModified });
}

function makeStoredDoc(overrides: Partial<StoredDocument> & { documentId: string; filename: string }): StoredDocument {
  return {
    workspaceId: 'ws_test123456',
    fileType: 'txt',
    fileSizeBytes: 512,
    uploadedAt: '2026-12-27T06:00:00.000Z',
    updatedAt: '2026-12-27T06:00:00.000Z',
    status: 'ready',
    contentHash: 'abcd1234efgh5678',
    chunkCount: 2,
    avgChunkChars: 240,
    embeddingModel: 'BAAI/bge-small-en-v1.5',
    embeddingDimension: 384,
    embeddingEncoding: 'base64_f16',
    extraction: {
      raw_char_count: 500,
      cleaned_char_count: 480,
      word_count: 72,
      total_pages: null,
      pages_with_text: null,
      empty_pages: [],
      encoding_used: 'utf-8-sig',
      warnings: [],
    },
    originalFile: null,
    ...overrides,
  };
}

describe('documentQueue & SavedDocumentsList Details', () => {
  it('keeps both files pending when selecting two files together', () => {
    const f1 = makeFile('security.txt', 'Security policy content.');
    const f2 = makeFile('operations.txt', 'Operations policy content.');

    const res = enqueuePendingFiles([], [f1, f2], validateSelectedFile);
    expect(res.addedCount).toBe(2);
    expect(res.duplicateNames).toEqual([]);
    expect(res.validationErrors).toEqual([]);
    expect(res.queue.map((item) => item.file.name)).toEqual([
      'security.txt',
      'operations.txt',
    ]);
    expect(res.queue.every((item) => item.status === 'pending')).toBe(true);
  });

  it('appends files across multiple subsequent selections without replacing prior ones', () => {
    const f1 = makeFile('security.txt', 'Security policy.');
    const f2 = makeFile('operations.txt', 'Operations policy.');
    const f3 = makeFile('onboarding.pdf', '%PDF-1.4 fake');

    const step1 = enqueuePendingFiles([], [f1], validateSelectedFile);
    const step2 = enqueuePendingFiles(step1.queue, [f2], validateSelectedFile);
    const step3 = enqueuePendingFiles(step2.queue, [f3], validateSelectedFile);

    expect(step3.queue.map((i) => i.file.name)).toEqual([
      'security.txt',
      'operations.txt',
      'onboarding.pdf',
    ]);
  });

  it('deduplicates files by name, size, and lastModified while allowing distinct versions', () => {
    const f1 = makeFile('security.txt', 'Hello', 1000);
    const dup = makeFile('security.txt', 'Hello', 1000);
    const modified = makeFile('security.txt', 'Hello', 2000);
    const resized = makeFile('security.txt', 'Hello world', 1000);

    const step1 = enqueuePendingFiles([], [f1, dup], validateSelectedFile);
    expect(step1.addedCount).toBe(1);
    expect(step1.duplicateNames).toEqual(['security.txt']);

    const step2 = enqueuePendingFiles(step1.queue, [dup, modified, resized], validateSelectedFile);
    expect(step2.addedCount).toBe(2);
    expect(step2.duplicateNames).toEqual(['security.txt']);
    expect(step2.queue).toHaveLength(3);
  });

  it('validates mixed valid and invalid selections independently', () => {
    const validTxt = makeFile('security.txt', 'Valid text.');
    const badExt = makeFile('image.png', 'binary');
    const emptyTxt = makeFile('empty.txt', '');
    const validDocx = makeFile('runbook.docx', 'PK\x03\x04content');

    const res = enqueuePendingFiles(
      [],
      [validTxt, badExt, emptyTxt, validDocx],
      validateSelectedFile,
    );
    expect(res.addedCount).toBe(2);
    expect(res.queue.map((i) => i.file.name)).toEqual(['security.txt', 'runbook.docx']);
    expect(res.validationErrors).toHaveLength(2);
    expect(res.validationErrors[0]).toContain('image.png');
    expect(res.validationErrors[1]).toContain('empty.txt');
  });

  it('removes only the processed file and preserves remaining pending files', () => {
    const f1 = makeFile('security.txt', 'Security policy.');
    const f2 = makeFile('operations.txt', 'Operations policy.');
    const { queue } = enqueuePendingFiles([], [f1, f2], validateSelectedFile);

    const afterSuccess = removePendingItem(queue, getPendingFileKey(f1));
    expect(afterSuccess.map((i) => i.file.name)).toEqual(['operations.txt']);
    expect(afterSuccess[0].status).toBe('pending');
  });

  it('keeps failed file with its error message and leaves other pending files untouched', () => {
    const f1 = makeFile('security.txt', 'Security policy.');
    const f2 = makeFile('operations.txt', 'Operations policy.');
    const { queue } = enqueuePendingFiles([], [f1, f2], validateSelectedFile);

    const afterFail = updatePendingItem(queue, getPendingFileKey(f1), {
      status: 'error',
      errorMessage: 'Corrupted document.',
    });
    expect(afterFail).toHaveLength(2);
    expect(afterFail[0].status).toBe('error');
    expect(afterFail[0].errorMessage).toBe('Corrupted document.');
    expect(afterFail[1].file.name).toBe('operations.txt');
    expect(afterFail[1].status).toBe('pending');
    expect(afterFail[1].errorMessage).toBeNull();
  });

  it('toggles Details expansion independently per document ID', () => {
    const initial = new Set<string>();
    const afterOpenA = toggleExpandedDocumentId(initial, 'doc_sec');
    expect(afterOpenA.has('doc_sec')).toBe(true);
    expect(afterOpenA.has('doc_ops')).toBe(false);

    const afterOpenB = toggleExpandedDocumentId(afterOpenA, 'doc_ops');
    expect(afterOpenB.has('doc_sec')).toBe(true);
    expect(afterOpenB.has('doc_ops')).toBe(true);

    const afterCloseA = toggleExpandedDocumentId(afterOpenB, 'doc_sec');
    expect(afterCloseA.has('doc_sec')).toBe(false);
    expect(afterCloseA.has('doc_ops')).toBe(true);
  });

  it('builds Details view model directly from persisted StoredDocument', () => {
    const pdfDoc = makeStoredDoc({
      documentId: 'doc_pdf',
      filename: 'guide.pdf',
      fileType: 'pdf',
      fileSizeBytes: 2048,
      chunkCount: 4,
      extraction: {
        raw_char_count: 1400,
        cleaned_char_count: 1234,
        word_count: 200,
        total_pages: 3,
        pages_with_text: 2,
        empty_pages: [2],
        encoding_used: null,
        warnings: ['1 of 3 page(s) contained no extractable text.'],
      },
    });

    const details = buildDocumentDetails(pdfDoc);
    expect(details).toEqual({
      chunkCount: 4,
      extractedCharCount: 1234,
      pageCountLabel: '2 / 3',
      uploadedAt: '2026-12-27T06:00:00.000Z',
      fileTypeLabel: 'PDF',
      fileSizeBytes: 2048,
      warnings: ['1 of 3 page(s) contained no extractable text.'],
    });
  });

  it('renders compact default rows and independent Details panels from persisted records', () => {
    const secDoc = makeStoredDoc({
      documentId: 'doc_sec',
      filename: 'security.txt',
      chunkCount: 3,
      fileSizeBytes: 750,
      extraction: {
        raw_char_count: 740,
        cleaned_char_count: 720,
        word_count: 105,
        total_pages: null,
        pages_with_text: null,
        empty_pages: [],
        encoding_used: 'utf-8-sig',
        warnings: ['File was not valid UTF-8; decoded using Windows-1252 fallback.'],
      },
    });
    const opsDoc = makeStoredDoc({
      documentId: 'doc_ops',
      filename: 'operations.pdf',
      fileType: 'pdf',
      chunkCount: 5,
      fileSizeBytes: 4096,
      extraction: {
        raw_char_count: 2200,
        cleaned_char_count: 2100,
        word_count: 340,
        total_pages: 3,
        pages_with_text: 2,
        empty_pages: [2],
        encoding_used: null,
        warnings: [],
      },
    });

    // Collapsed by default: filenames & Saved badges shown; metadata hidden.
    const collapsedHtml = renderToStaticMarkup(
      createElement(SavedDocumentsList, {
        documents: [secDoc, opsDoc],
        onDelete: async () => undefined,
      }),
    );
    expect(collapsedHtml).toContain('security.txt');
    expect(collapsedHtml).toContain('operations.pdf');
    expect(collapsedHtml).toContain('Saved');
    expect(collapsedHtml).toContain('Details');
    expect(collapsedHtml).not.toContain('Extracted chars');
    expect(collapsedHtml).not.toContain('id="doc-details-doc_sec"');
    expect(collapsedHtml).not.toContain('id="doc-details-doc_ops"');

    // Only security.txt expanded: its metadata & warning show; operations.pdf remains collapsed.
    const oneExpandedHtml = renderToStaticMarkup(
      createElement(SavedDocumentsList, {
        documents: [secDoc, opsDoc],
        onDelete: async () => undefined,
        defaultExpandedIds: ['doc_sec'],
      }),
    );
    expect(oneExpandedHtml).toContain('id="doc-details-doc_sec"');
    expect(oneExpandedHtml).toContain('720');
    expect(oneExpandedHtml).toContain('750 B');
    expect(oneExpandedHtml).toContain('Windows-1252 fallback');
    expect(oneExpandedHtml).not.toContain('id="doc-details-doc_ops"');
    expect(oneExpandedHtml).not.toContain('2,100');

    // PDF expanded shows page count.
    const pdfExpandedHtml = renderToStaticMarkup(
      createElement(SavedDocumentsList, {
        documents: [secDoc, opsDoc],
        onDelete: async () => undefined,
        defaultExpandedIds: ['doc_ops'],
      }),
    );
    expect(pdfExpandedHtml).toContain('id="doc-details-doc_ops"');
    expect(pdfExpandedHtml).toContain('2 / 3');
    expect(pdfExpandedHtml).toContain('PDF');
    expect(pdfExpandedHtml).not.toContain('id="doc-details-doc_sec"');
  });
});
