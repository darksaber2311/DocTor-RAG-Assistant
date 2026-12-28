import { AlertCircle, HardDrive, Info, Loader2, RefreshCw } from 'lucide-react';
import { DocumentUploader } from '../components/DocumentUploader';
import { SavedDocumentsList } from '../components/SavedDocumentsList';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatFileSize } from '../services/ingestService';

export function DocumentsPage() {
  const { status, errorMessage, metadata, documents, refresh, deleteDocument } =
    useWorkspace();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <section className="space-y-1.5 border-b border-border/80 pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-[28px]">
          Documents
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-ink-secondary">
          Upload a PDF, DOCX, or TXT document to extract text, split it into
          overlapping chunks, generate 384-dimensional FastEmbed embeddings, and
          save it locally in your browser.
        </p>
      </section>

      {/* Honest browser-local persistence notice */}
      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-accent-soft/80 px-4 py-3 text-xs leading-relaxed text-accent-text">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <p>
          <span className="font-semibold">Browser-local storage (IndexedDB):</span>{' '}
          Processed documents, chunks, and compact embeddings persist across refreshes
          in this browser only. Data is not cloud-synced across devices or accounts.
        </p>
      </div>

      {/* Workspace restore error state */}
      {status === 'error' && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-terracotta-border bg-terracotta-soft px-4 py-3.5 text-xs text-terracotta-text sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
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
            className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-terracotta-border bg-ivory px-3 py-1.5 text-xs font-medium text-terracotta-text transition-colors hover:bg-sand"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Upload & ingest */}
      <DocumentUploader />

      {/* Saved library section */}
      <section aria-label="Saved documents" className="space-y-3 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-ink-muted" aria-hidden="true" />
            <h2 className="text-sm font-semibold tracking-tight text-ink">
              Saved documents
            </h2>
            {status === 'ready' && metadata && (
              <span className="rounded-full border border-border bg-beige px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ink-secondary">
                {metadata.documentCount}
              </span>
            )}
          </div>

          {status === 'ready' && metadata && metadata.documentCount > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums text-ink-muted">
              <span>
                {metadata.totalChunkCount.toLocaleString()}{' '}
                {metadata.totalChunkCount === 1 ? 'chunk' : 'chunks'}
              </span>
              <span aria-hidden="true">&middot;</span>
              <span>{formatFileSize(metadata.totalSizeBytes)}</span>
              {metadata.workspaceHash && (
                <span
                  className="rounded-md border border-border bg-ivory px-1.5 py-0.5 font-mono text-[10px] text-ink-muted"
                  title={`Workspace ID: ${metadata.workspaceId}`}
                >
                  hash:{metadata.workspaceHash}
                </span>
              )}
            </div>
          )}
        </div>

        {status === 'loading' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2.5 rounded-2xl border border-border bg-ivory px-5 py-10 text-[13px] text-ink-secondary shadow-xs"
          >
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
            Restoring saved documents from browser storage…
          </div>
        ) : status === 'ready' ? (
          <SavedDocumentsList
            documents={documents}
            onDelete={deleteDocument}
          />
        ) : null}
      </section>
    </div>
  );
}
