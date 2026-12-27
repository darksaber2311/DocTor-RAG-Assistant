import { AlertCircle, ArrowRight, FileText, FolderOpen, Loader2, Upload } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatFileSize } from '../services/ingestService';

export function EmptyDocumentsState() {
  const { status, errorMessage, metadata } = useWorkspace();

  if (status === 'loading') {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-6 py-10 text-xs text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
        Restoring workspace from browser storage…
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div
        role="alert"
        className="rounded-2xl border border-rose-200 bg-rose-50 px-6 py-8 text-center"
      >
        <AlertCircle className="mx-auto h-6 w-6 text-rose-600" />
        <h2 className="mt-3 text-sm font-semibold text-rose-800">
          Browser storage unavailable
        </h2>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-rose-700">
          {errorMessage ?? 'Unable to restore saved documents from IndexedDB.'}
        </p>
        <Link
          to="/documents"
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100"
        >
          Open Documents
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    );
  }

  if (metadata && metadata.documentCount > 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white px-6 py-8 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {metadata.documentCount} saved document
                {metadata.documentCount === 1 ? '' : 's'} ready
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                {metadata.totalChunkCount.toLocaleString()}{' '}
                {metadata.totalChunkCount === 1 ? 'chunk' : 'chunks'} &middot;{' '}
                {formatFileSize(metadata.totalSizeBytes)} stored locally in this
                browser&apos;s IndexedDB.
              </p>
            </div>
          </div>
          <Link
            to="/documents"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
          >
            Manage documents
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center shadow-xs">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
        <FolderOpen className="h-6 w-6" />
      </div>
      <h2 className="mt-4 text-base font-semibold text-slate-900">
        Your document library is empty
      </h2>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-slate-500">
        Upload PDF, DOCX, or TXT files to process and store them locally in your
        browser&apos;s IndexedDB.
      </p>
      <div className="mt-6 flex flex-col items-center justify-center gap-2 sm:flex-row">
        <Link
          to="/documents"
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
        >
          <Upload className="h-3.5 w-3.5" />
          Upload documents
        </Link>
      </div>
    </div>
  );
}
