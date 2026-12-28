import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HardDrive,
  Loader2,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { formatFileSize } from '../services/ingestService';
import type { StoredDocument } from '../types/storage';
import {
  buildDocumentDetails,
  toggleExpandedDocumentId,
} from '../utils/documentQueue';

interface SavedDocumentsListProps {
  documents: StoredDocument[];
  onDelete: (documentId: string) => Promise<void>;
  /** Optional initial expanded document IDs (primarily for testing). */
  defaultExpandedIds?: string[];
}

function formatUploadDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getFileBadgeLabel(filename: string, fileType: string): string {
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex !== -1 && dotIndex < filename.length - 1) {
    return filename.slice(dotIndex + 1).toUpperCase().slice(0, 5);
  }
  return fileType.replace(/^\./, '').toUpperCase().slice(0, 5) || 'FILE';
}

export function SavedDocumentsList({
  documents,
  onDelete,
  defaultExpandedIds,
}: SavedDocumentsListProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(defaultExpandedIds ?? []),
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleToggleDetails = (documentId: string) => {
    setExpandedIds((prev) => toggleExpandedDocumentId(prev, documentId));
  };

  const handleConfirmDelete = async (documentId: string) => {
    setDeletingId(documentId);
    setDeleteError(null);
    try {
      await onDelete(documentId);
      setConfirmDeleteId(null);
      setExpandedIds((prev) => {
        if (!prev.has(documentId)) return prev;
        const next = new Set(prev);
        next.delete(documentId);
        return next;
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message
          : 'Unable to delete document from browser storage.';
      setDeleteError(message);
    } finally {
      setDeletingId(null);
    }
  };

  if (documents.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border-strong bg-ivory px-6 py-10 text-center shadow-xs">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-beige text-ink-muted ring-1 ring-inset ring-border">
          <HardDrive className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="mt-3.5 text-sm font-semibold text-ink">
          No saved documents yet
        </h3>
        <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-ink-secondary">
          Upload PDF, DOCX, or TXT files above to process and store them locally in this
          browser&apos;s IndexedDB.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {deleteError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-terracotta-border bg-terracotta-soft px-4 py-3 text-xs text-terracotta-text"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" aria-hidden="true" />
          <p className="break-words">{deleteError}</p>
        </div>
      )}

      <ul className="space-y-2.5" aria-label="Saved documents">
        {documents.map((doc) => {
          const isDeleting = deletingId === doc.documentId;
          const isConfirming = confirmDeleteId === doc.documentId;
          const isExpanded = expandedIds.has(doc.documentId);
          const details = isExpanded ? buildDocumentDetails(doc) : null;
          const detailsPanelId = `doc-details-${doc.documentId}`;
          const fileBadge = getFileBadgeLabel(doc.filename, doc.fileType);

          return (
            <li
              key={doc.documentId}
              className="rounded-xl border border-border bg-ivory p-4 shadow-xs transition-colors duration-150 hover:border-border-strong"
            >
              {/* Compact default row: filename, status, Details toggle, Delete control */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-[10px] font-bold tracking-wider text-accent-text ring-1 ring-inset ring-border"
                    aria-hidden="true"
                  >
                    {fileBadge}
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <p className="min-w-0 break-words text-sm font-semibold text-ink sm:truncate">
                      {doc.filename}
                    </p>
                    {doc.status === 'ready' ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sage-border bg-sage-soft px-2 py-0.5 text-[10px] font-medium text-sage-text">
                        <CheckCircle2 className="h-3 w-3 text-sage" aria-hidden="true" />
                        Saved
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-terracotta-border bg-terracotta-soft px-2 py-0.5 text-[10px] font-medium text-terracotta-text">
                        <AlertTriangle className="h-3 w-3 text-terracotta" aria-hidden="true" />
                        Error
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleDetails(doc.documentId)}
                    aria-expanded={isExpanded}
                    aria-controls={detailsPanelId}
                    aria-label={`${isExpanded ? 'Hide' : 'Show'} details for ${doc.filename}`}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                      isExpanded
                        ? 'border-accent-secondary bg-accent-soft text-accent-text'
                        : 'border-border bg-ivory text-ink-secondary hover:border-border-strong hover:bg-sand hover:text-ink'
                    }`}
                  >
                    Details
                    {isExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>

                  {isConfirming ? (
                    <>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[34px] rounded-lg border border-border bg-ivory px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-sand hover:text-ink disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleConfirmDelete(doc.documentId)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-terracotta px-3 py-1.5 text-xs font-medium text-ink-on-accent transition-colors hover:bg-terracotta-hover disabled:opacity-60"
                      >
                        {isDeleting ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            Deleting…
                          </>
                        ) : (
                          'Confirm delete'
                        )}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => {
                        setDeleteError(null);
                        setConfirmDeleteId(doc.documentId);
                      }}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-ivory px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-terracotta-border hover:bg-terracotta-soft hover:text-terracotta-text disabled:opacity-50"
                      aria-label={`Delete ${doc.filename}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  )}
                </div>
              </div>

              {/* Independent expandable metadata panel backed by persisted IndexedDB StoredDocument */}
              {isExpanded && details && (
                <div
                  id={detailsPanelId}
                  className="mt-3.5 space-y-3 border-t border-border/80 pt-3.5"
                >
                  <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    <div className="rounded-lg border border-border/70 bg-parchment/80 px-3 py-2.5">
                      <dt className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        Chunks
                      </dt>
                      <dd className="mt-0.5 text-[13px] font-semibold tabular-nums text-ink">
                        {details.chunkCount.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-border/70 bg-parchment/80 px-3 py-2.5">
                      <dt className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        Extracted chars
                      </dt>
                      <dd className="mt-0.5 text-[13px] font-semibold tabular-nums text-ink">
                        {details.extractedCharCount.toLocaleString()}
                      </dd>
                    </div>
                    {details.pageCountLabel !== null && (
                      <div className="rounded-lg border border-border/70 bg-parchment/80 px-3 py-2.5">
                        <dt className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                          Pages
                        </dt>
                        <dd className="mt-0.5 text-[13px] font-semibold tabular-nums text-ink">
                          {details.pageCountLabel}
                        </dd>
                      </div>
                    )}
                    <div className="rounded-lg border border-border/70 bg-parchment/80 px-3 py-2.5">
                      <dt className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        File type
                      </dt>
                      <dd className="mt-0.5 text-[13px] font-semibold text-ink">
                        {details.fileTypeLabel}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-border/70 bg-parchment/80 px-3 py-2.5">
                      <dt className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        File size
                      </dt>
                      <dd className="mt-0.5 text-[13px] font-semibold tabular-nums text-ink">
                        {formatFileSize(details.fileSizeBytes)}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-border/70 bg-parchment/80 px-3 py-2.5">
                      <dt className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        Uploaded
                      </dt>
                      <dd className="mt-0.5 text-[13px] font-semibold tabular-nums text-ink">
                        {formatUploadDate(details.uploadedAt)}
                      </dd>
                    </div>
                  </dl>

                  {details.warnings.length > 0 && (
                    <div className="rounded-lg border border-ochre-border bg-ochre-soft px-3.5 py-2.5 text-xs leading-relaxed text-ochre-text">
                      <p className="mb-1 flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-ochre" aria-hidden="true" />
                        Extraction warnings
                      </p>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {details.warnings.map((warning) => (
                          <li key={warning} className="break-words">{warning}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
