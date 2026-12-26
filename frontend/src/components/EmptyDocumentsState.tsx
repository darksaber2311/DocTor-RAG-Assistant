import { FolderOpen, Upload } from 'lucide-react';

export function EmptyDocumentsState() {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center shadow-xs">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
        <FolderOpen className="h-6 w-6" />
      </div>
      <h2 className="mt-4 text-base font-semibold text-slate-900">
        Your document library is empty
      </h2>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-slate-500">
        No documents have been added to this workspace yet. Document upload, parsing,
        and indexing will be introduced in a later phase.
      </p>
      <div className="mt-6 flex flex-col items-center justify-center gap-2 sm:flex-row">
        <button
          type="button"
          disabled
          className="inline-flex cursor-not-allowed items-center gap-2 rounded-lg border border-slate-200 bg-slate-100 px-4 py-2 text-xs font-medium text-slate-400"
        >
          <Upload className="h-3.5 w-3.5" />
          Upload documents (coming later)
        </button>
      </div>
    </div>
  );
}
