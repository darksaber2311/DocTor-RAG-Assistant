import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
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
      <div className="rounded-2xl border border-slate-200 bg-white px-5 py-8 text-center">
        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
          <HardDrive className="h-5 w-5" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-slate-900">
          No saved documents yet
        </h3>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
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
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{deleteError}</p>
        </div>
      )}

      <ul className="space-y-2.5" aria-label="Saved documents">
        {documents.map((doc) => {
          const isDeleting = deletingId === doc.documentId;
          const isConfirming = confirmDeleteId === doc.documentId;
          const isExpanded = expandedIds.has(doc.documentId);
          const details = isExpanded ? buildDocumentDetails(doc) : null;
          const detailsPanelId = `doc-details-${doc.documentId}`;

          return (
            <li
              key={doc.documentId}
              className="rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300"
            >
              {/* Compact default row: filename, status, Details toggle, Delete control */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {doc.filename}
                    </p>
                    {doc.status === 'ready' ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" />
                        Saved
                      </span>
                    ) : (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-700">
                        <AlertTriangle className="h-3 w-3" />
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
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      isExpanded
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    Details
                    {isExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>

                  {isConfirming ? (
                    <>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleConfirmDelete(doc.documentId)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-60"
                      >
                        {isDeleting ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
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
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                      aria-label={`Delete ${doc.filename}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  )}
                </div>
              </div>

              {/* Independent expandable metadata panel backed by persisted IndexedDB StoredDocument */}
              {isExpanded && details && (
                <div
                  id={detailsPanelId}
                  className="mt-3 space-y-3 border-t border-slate-100 pt-3"
                >
                  <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        Chunks
                      </dt>
                      <dd className="mt-0.5 text-xs font-semibold text-slate-900">
                        {details.chunkCount.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        Extracted chars
                      </dt>
                      <dd className="mt-0.5 text-xs font-semibold text-slate-900">
                        {details.extractedCharCount.toLocaleString()}
                      </dd>
                    </div>
                    {details.pageCountLabel !== null && (
                      <div className="rounded-lg bg-slate-50 px-3 py-2">
                        <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                          Pages
                        </dt>
                        <dd className="mt-0.5 text-xs font-semibold text-slate-900">
                          {details.pageCountLabel}
                        </dd>
                      </div>
                    )}
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        File type
                      </dt>
                      <dd className="mt-0.5 text-xs font-semibold text-slate-900">
                        {details.fileTypeLabel}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        File size
                      </dt>
                      <dd className="mt-0.5 text-xs font-semibold text-slate-900">
                        {formatFileSize(details.fileSizeBytes)}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-slate-50 px-3 py-2">
                      <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        Uploaded
                      </dt>
                      <dd className="mt-0.5 text-xs font-semibold text-slate-900">
                        {formatUploadDate(details.uploadedAt)}
                      </dd>
                    </div>
                  </dl>

                  {details.warnings.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
                      <p className="mb-1 flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        Extraction warnings
                      </p>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {details.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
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
