import { AlertCircle, HardDrive, Info, Loader2, RefreshCw } from 'lucide-react';
import { DocumentUploader } from '../components/DocumentUploader';
import { SavedDocumentsList } from '../components/SavedDocumentsList';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatFileSize } from '../services/ingestService';

export function DocumentsPage() {
  const { status, errorMessage, metadata, documents, refresh, deleteDocument } =
    useWorkspace();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="space-y-1.5">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Documents
        </h1>
        <p className="text-sm leading-relaxed text-slate-600">
          Upload a PDF, DOCX, or TXT document to extract text, split it into
          overlapping chunks, generate 384-dimensional FastEmbed embeddings, and
          save it locally in your browser.
        </p>
      </section>

      {/* Honest browser-local persistence notice */}
      <div className="flex items-start gap-2.5 rounded-xl border border-indigo-100 bg-indigo-50/70 px-4 py-3 text-xs leading-relaxed text-indigo-800">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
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
          className="flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-xs text-rose-700 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Browser storage unavailable</p>
              <p className="mt-0.5 leading-relaxed">
                {errorMessage ?? 'Unable to open IndexedDB for this workspace.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Upload & ingest */}
      <DocumentUploader />

      {/* Saved library section */}
      <section aria-label="Saved documents" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900">
              Saved documents
            </h2>
            {status === 'ready' && metadata && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {metadata.documentCount}
              </span>
            )}
          </div>

          {status === 'ready' && metadata && metadata.documentCount > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span>
                {metadata.totalChunkCount.toLocaleString()}{' '}
                {metadata.totalChunkCount === 1 ? 'chunk' : 'chunks'}
              </span>
              <span aria-hidden="true">&middot;</span>
              <span>{formatFileSize(metadata.totalSizeBytes)}</span>
              {metadata.workspaceHash && (
                <>
                  <span aria-hidden="true">&middot;</span>
                  <span
                    className="font-mono text-[10px] text-slate-400"
                    title={`Workspace ID: ${metadata.workspaceId}`}
                  >
                    hash:{metadata.workspaceHash}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {status === 'loading' ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-8 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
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
