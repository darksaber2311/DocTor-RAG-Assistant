import type { StoredDocument } from '../types/storage';

export type PendingUploadStatus = 'pending' | 'ingesting' | 'saving' | 'error';

export interface PendingUploadItem {
  /** Stable local queue key derived from name, size, and lastModified. */
  id: string;
  file: File;
  status: PendingUploadStatus;
  errorMessage: string | null;
}

export interface EnqueueResult {
  queue: PendingUploadItem[];
  addedCount: number;
  duplicateNames: string[];
  validationErrors: string[];
}

export interface DocumentDetailsView {
  chunkCount: number;
  extractedCharCount: number;
  pageCountLabel: string | null;
  uploadedAt: string;
  fileTypeLabel: string;
  fileSizeBytes: number;
  warnings: string[];
}

/**
 * Compute a deduplication key for a selected File using name, size, and lastModified.
 */
export function getPendingFileKey(file: Pick<File, 'name' | 'size' | 'lastModified'>): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

/**
 * Append incoming files to the existing pending queue without replacing prior items.
 * - Deduplicates using name, size, and lastModified.
 * - Validates each file independently so invalid files never block valid ones.
 */
export function enqueuePendingFiles(
  existingQueue: PendingUploadItem[],
  incomingFiles: readonly File[],
  validateFile: (file: File) => string | null,
): EnqueueResult {
  const seenKeys = new Set(existingQueue.map((item) => item.id));
  const nextQueue = [...existingQueue];
  const duplicateNames: string[] = [];
  const validationErrors: string[] = [];
  let addedCount = 0;

  for (const file of incomingFiles) {
    const key = getPendingFileKey(file);
    if (seenKeys.has(key)) {
      duplicateNames.push(file.name);
      continue;
    }

    const validationError = validateFile(file);
    if (validationError) {
      validationErrors.push(`${file.name}: ${validationError}`);
      continue;
    }

    seenKeys.add(key);
    nextQueue.push({
      id: key,
      file,
      status: 'pending',
      errorMessage: null,
    });
    addedCount += 1;
  }

  return {
    queue: nextQueue,
    addedCount,
    duplicateNames,
    validationErrors,
  };
}

/**
 * Remove a single item from the pending queue, leaving all other items intact.
 */
export function removePendingItem(
  queue: PendingUploadItem[],
  itemId: string,
): PendingUploadItem[] {
  return queue.filter((item) => item.id !== itemId);
}

/**
 * Immutably update one pending queue item by id.
 */
export function updatePendingItem(
  queue: PendingUploadItem[],
  itemId: string,
  patch: Partial<Pick<PendingUploadItem, 'status' | 'errorMessage'>>,
): PendingUploadItem[] {
  return queue.map((item) =>
    item.id === itemId ? { ...item, ...patch } : item,
  );
}

/**
 * Toggle expansion of a single document ID without affecting any other document.
 */
export function toggleExpandedDocumentId(
  expandedIds: ReadonlySet<string>,
  documentId: string,
): Set<string> {
  const next = new Set(expandedIds);
  if (next.has(documentId)) {
    next.delete(documentId);
  } else {
    next.add(documentId);
  }
  return next;
}

/**
 * Derive all Details panel metadata directly from a persisted IndexedDB StoredDocument.
 */
export function buildDocumentDetails(doc: StoredDocument): DocumentDetailsView {
  const totalPages = doc.extraction.total_pages;
  const pageCountLabel =
    totalPages !== null
      ? `${doc.extraction.pages_with_text ?? 0} / ${totalPages}`
      : null;

  return {
    chunkCount: doc.chunkCount,
    extractedCharCount: doc.extraction.cleaned_char_count,
    pageCountLabel,
    uploadedAt: doc.uploadedAt,
    fileTypeLabel: doc.fileType.toUpperCase(),
    fileSizeBytes: doc.fileSizeBytes,
    warnings: doc.extraction.warnings,
  };
}
