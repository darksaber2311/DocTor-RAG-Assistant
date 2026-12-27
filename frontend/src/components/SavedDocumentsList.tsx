import {
  AlertTriangle,
  FileText,
  HardDrive,
  Loader2,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { formatFileSize } from '../services/ingestService';
import type { StoredDocument } from '../types/storage';

interface SavedDocumentsListProps {
  documents: StoredDocument[];
  onDelete: (documentId: string) => Promise<void>;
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
}: SavedDocumentsListProps) {
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleConfirmDelete = async (documentId: string) => {
    setDeletingId(documentId);
    setDeleteError(null);
    try {
      await onDelete(documentId);
      setConfirmDeleteId(null);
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
          Upload a PDF, DOCX, or TXT file above to process and store it locally in this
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
          const warningCount = doc.extraction.warnings.length;

          return (
            <li
              key={doc.documentId}
              className="rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {doc.filename}
                      </p>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                        {doc.fileType}
                      </span>
                      {warningCount > 0 && (
                        <span
                          className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700"
                          title={doc.extraction.warnings.join(' ')}
                        >
                          <AlertTriangle className="h-3 w-3" />
                          {warningCount} warning{warningCount > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span>{formatFileSize(doc.fileSizeBytes)}</span>
                      <span>
                        {doc.chunkCount} chunk{doc.chunkCount === 1 ? '' : 's'}
                      </span>
                      {doc.extraction.total_pages !== null && (
                        <span>
                          {doc.extraction.pages_with_text ?? 0}/{doc.extraction.total_pages}{' '}
                          pages
                        </span>
                      )}
                      <span>{formatUploadDate(doc.uploadedAt)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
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
            </li>
          );
        })}
      </ul>
    </div>
  );
}
