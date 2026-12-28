import { AlertCircle, ArrowRight, FileText, FolderOpen, Loader2, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatFileSize } from '../services/ingestService';

export function EmptyDocumentsState() {
  const { status, errorMessage, metadata } = useWorkspace();

  if (status === 'loading') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-center gap-2.5 rounded-2xl border border-border bg-ivory px-6 py-9 text-[13px] text-ink-secondary shadow-xs"
      >
        <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
        Restoring workspace from browser storage…
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-terracotta-border bg-terracotta-soft px-6 py-8 text-center"
      >
        <AlertCircle className="mx-auto h-6 w-6 text-terracotta" aria-hidden="true" />
        <h2 className="mt-3 text-sm font-semibold text-terracotta-text">
          Browser storage unavailable
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-terracotta-text">
          {errorMessage ?? 'Unable to restore saved documents from IndexedDB.'}
        </p>
        <Link
          to="/documents"
          className="mt-4 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-terracotta-border bg-ivory px-4 py-2 text-xs font-medium text-terracotta-text transition-colors hover:bg-sand"
        >
          Open Documents
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    );
  }

  if (metadata && metadata.documentCount > 0) {
    return (
      <div className="rounded-2xl border border-border bg-ivory px-5 py-5 shadow-xs sm:px-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent ring-1 ring-inset ring-border">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-ink tabular-nums">
                {metadata.documentCount} saved document
                {metadata.documentCount === 1 ? '' : 's'} ready
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary tabular-nums">
                {metadata.totalChunkCount.toLocaleString()}{' '}
                {metadata.totalChunkCount === 1 ? 'chunk' : 'chunks'} &middot;{' '}
                {formatFileSize(metadata.totalSizeBytes)} stored locally in this
                browser&apos;s IndexedDB.
              </p>
            </div>
          </div>
          <Link
            to="/documents"
            className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-ink-on-accent shadow-xs transition-colors duration-150 hover:bg-accent-hover"
          >
            Manage documents
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-dashed border-border-strong bg-ivory px-6 py-7 text-center shadow-xs sm:py-8">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent ring-1 ring-inset ring-border">
        <FolderOpen className="h-5 w-5" aria-hidden="true" />
      </div>
      <h2 className="mt-3.5 text-base font-semibold text-ink">
        Your document library is empty
      </h2>
      <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-ink-secondary">
        Upload PDF, DOCX, or TXT files to process and store them locally in your
        browser&apos;s IndexedDB.
      </p>
      <div className="mt-5 flex flex-col items-center justify-center gap-2 sm:flex-row">
        <Link
          to="/documents"
          className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-ink-on-accent shadow-xs transition-colors duration-150 hover:bg-accent-hover"
        >
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          Upload documents
        </Link>
      </div>
    </div>
  );
}
