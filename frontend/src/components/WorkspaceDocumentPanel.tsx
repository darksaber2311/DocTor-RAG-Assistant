import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatFileSize } from '../services/ingestService';
import { DocumentUploader } from './DocumentUploader';

function getFileBadgeLabel(filename: string, fileType: string): string {
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex !== -1 && dotIndex < filename.length - 1) {
    return filename.slice(dotIndex + 1).toUpperCase().slice(0, 5);
  }
  return fileType.replace(/^\./, '').toUpperCase().slice(0, 5) || 'FILE';
}

/**
 * Unified Workspace document area combining direct file upload, shared pending/
 * processing queue, and a compact list of processed documents synced live with
 * the Documents page via WorkspaceContext.
 */
export function WorkspaceDocumentPanel() {
  const {
    status,
    errorMessage,
    metadata,
    documents,
    pendingQueue,
    refresh,
    deleteDocument,
  } = useWorkspace();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const readyCount = metadata?.documentCount ?? 0;
  const totalChunks = metadata?.totalChunkCount ?? 0;
  const pendingCount = pendingQueue.length;

  const handleConfirmDelete = async (documentId: string) => {
    setDeletingId(documentId);
    setDeleteError(null);
    try {
      await deleteDocument(documentId);
      setConfirmDeleteId(null);
    } catch (error) {
      setDeleteError(
        error instanceof Error && error.message.trim()
          ? error.message
          : 'Unable to delete document from browser storage.',
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section
      aria-label="Workspace documents"
      className="overflow-hidden rounded-2xl border border-border bg-ivory shadow-xs"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent ring-1 ring-inset ring-border">
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-ink">
                Documents
              </h2>
              {status === 'ready' && readyCount > 0 && (
                <span className="rounded-full border border-sage-border bg-sage-soft px-2 py-0.5 text-[10px] font-semibold tabular-nums text-sage-text">
                  {readyCount} ready
                </span>
              )}
              {pendingCount > 0 && (
                <span className="rounded-full border border-ochre-border bg-ochre-soft px-2 py-0.5 text-[10px] font-semibold tabular-nums text-ochre-text">
                  {pendingCount} pending
                </span>
              )}
            </div>
            <p className="text-xs leading-snug text-ink-muted tabular-nums">
              {status === 'ready' && readyCount > 0
                ? `${totalChunks.toLocaleString()} indexed ${totalChunks === 1 ? 'chunk' : 'chunks'} · ${formatFileSize(metadata?.totalSizeBytes ?? 0)}`
                : 'Upload and process files here to chat immediately.'}
            </p>
          </div>
        </div>

        <Link
          to="/documents"
          className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg border border-border bg-ivory px-2.5 py-1 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:bg-sand hover:text-ink"
        >
          Manage &amp; inspect
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>

      {/* Body */}
      <div className="space-y-4 p-4 sm:p-5">
        {status === 'loading' && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2 rounded-xl border border-border bg-parchment/55 px-4 py-5 text-xs text-ink-secondary"
          >
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
            Restoring workspace from browser storage…
          </div>
        )}

        {status === 'error' && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-xl border border-terracotta-border bg-terracotta-soft px-4 py-3 text-xs text-terracotta-text sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" aria-hidden="true" />
              <div>
                <p className="font-semibold">Browser storage unavailable</p>
                <p className="mt-0.5 break-words leading-relaxed">
                  {errorMessage ?? 'Unable to open IndexedDB for this workspace.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex min-h-[32px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-terracotta-border bg-ivory px-3 py-1 text-xs font-medium text-terracotta-text transition-colors hover:bg-sand"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {/* Direct upload & shared pending/processing queue */}
        <DocumentUploader variant="compact" />

        {/* Compact processed / ready documents list */}
        {status === 'ready' && documents.length > 0 && (
          <div className="space-y-2 border-t border-border/70 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-xs font-semibold text-ink">
                Processed documents
                <span className="rounded-full border border-border bg-beige px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ink-secondary">
                  {documents.length}
                </span>
              </h3>
            </div>

            {deleteError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-terracotta-border bg-terracotta-soft px-3 py-2 text-xs text-terracotta-text"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-terracotta" aria-hidden="true" />
                <p className="break-words">{deleteError}</p>
              </div>
            )}

            <ul className="space-y-1.5" aria-label="Processed workspace documents">
              {documents.map((doc) => {
                const isDeleting = deletingId === doc.documentId;
                const isConfirming = confirmDeleteId === doc.documentId;
                const fileBadge = getFileBadgeLabel(doc.filename, doc.fileType);

                return (
                  <li
                    key={doc.documentId}
                    className="rounded-xl border border-border bg-parchment/45 px-3 py-2.5 transition-colors duration-150 hover:border-border-strong"
                  >
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <div
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-[9.5px] font-bold tracking-wider text-accent-text ring-1 ring-inset ring-border"
                          aria-hidden="true"
                        >
                          {fileBadge}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="min-w-0 break-words text-[13px] font-medium text-ink sm:truncate">
                              {doc.filename}
                            </p>
                            {doc.status === 'ready' ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sage-border bg-sage-soft px-1.5 py-0.5 text-[10px] font-medium text-sage-text">
                                <CheckCircle2 className="h-2.5 w-2.5 text-sage" aria-hidden="true" />
                                Ready
                              </span>
                            ) : (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-terracotta-border bg-terracotta-soft px-1.5 py-0.5 text-[10px] font-medium text-terracotta-text">
                                <AlertTriangle className="h-2.5 w-2.5 text-terracotta" aria-hidden="true" />
                                Error
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] tabular-nums text-ink-muted">
                            {fileBadge} &middot; {formatFileSize(doc.fileSizeBytes)} &middot;{' '}
                            {doc.chunkCount.toLocaleString()}{' '}
                            {doc.chunkCount === 1 ? 'chunk' : 'chunks'}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[30px] rounded-lg border border-border bg-ivory px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-sand hover:text-ink disabled:opacity-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleConfirmDelete(doc.documentId)}
                              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-terracotta px-2.5 py-1 text-[11px] font-medium text-ink-on-accent transition-colors hover:bg-terracotta-hover disabled:opacity-60"
                            >
                              {isDeleting ? (
                                <>
                                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                  Deleting…
                                </>
                              ) : (
                                'Confirm'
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
                            aria-label={`Delete ${doc.filename}`}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-border bg-ivory px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors duration-150 hover:border-terracotta-border hover:bg-terracotta-soft hover:text-terracotta-text disabled:opacity-50"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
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
        )}
      </div>
    </section>
  );
}
