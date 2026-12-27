import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  formatFileSize,
  ingestDocumentFile,
  validateSelectedFile,
} from '../services/ingestService';
import { ApiClientError } from '../types/api';
import { StorageError } from '../types/storage';
import {
  enqueuePendingFiles,
  removePendingItem,
  updatePendingItem,
  type PendingUploadItem,
} from '../utils/documentQueue';

export function DocumentUploader() {
  const { saveDocument, status: workspaceStatus } = useWorkspace();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [pendingQueue, setPendingQueue] = useState<PendingUploadItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [queueNotices, setQueueNotices] = useState<string[]>([]);
  const [lastSavedName, setLastSavedName] = useState<string | null>(null);

  const isAnyProcessing = processingId !== null;
  const storageUnavailable = workspaceStatus === 'error';

  const handleFilesAdded = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    const incoming = Array.from(fileList);
    const outcome = enqueuePendingFiles(pendingQueue, incoming, validateSelectedFile);
    const nextNotices: string[] = [...outcome.validationErrors];

    if (outcome.duplicateNames.length > 0) {
      const list = outcome.duplicateNames.join(', ');
      nextNotices.push(
        outcome.duplicateNames.length === 1
          ? `${list} is already in the pending queue.`
          : `Skipped duplicate pending files: ${list}.`,
      );
    }

    setLastSavedName(null);
    setPendingQueue(outcome.queue);
    setQueueNotices(nextNotices);
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    handleFilesAdded(event.target.files);
    // Reset input value so the same file can be re-selected after removal or processing.
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (storageUnavailable) return;
    handleFilesAdded(event.dataTransfer.files);
  };

  const handleRemoveItem = (itemId: string) => {
    if (processingId === itemId) return;
    setPendingQueue((prev) => removePendingItem(prev, itemId));
  };

  const handleProcessItem = async (item: PendingUploadItem) => {
    if (isAnyProcessing || storageUnavailable) return;

    setProcessingId(item.id);
    setLastSavedName(null);
    setPendingQueue((prev) =>
      updatePendingItem(prev, item.id, {
        status: 'ingesting',
        errorMessage: null,
      }),
    );

    try {
      const response = await ingestDocumentFile(item.file, {
        embeddingEncoding: 'base64_f16',
      });

      setPendingQueue((prev) =>
        updatePendingItem(prev, item.id, { status: 'saving' }),
      );
      await saveDocument(response, item.file);

      // Remove only the successfully saved file; keep all other pending items untouched.
      setPendingQueue((prev) => removePendingItem(prev, item.id));
      setLastSavedName(response.document.filename);
    } catch (error) {
      let message = 'Unable to process the document. Please try again.';
      if (error instanceof StorageError) {
        message = `Document was processed, but saving to browser storage failed: ${error.message}`;
      } else if (error instanceof ApiClientError) {
        message = error.message;
      }

      // Keep the failed file visible in the queue with an understandable error.
      setPendingQueue((prev) =>
        updatePendingItem(prev, item.id, {
          status: 'error',
          errorMessage: message,
        }),
      );
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Dropzone card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!storageUnavailable) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-2xl border border-dashed bg-white p-6 text-center transition-colors sm:p-8 ${
          storageUnavailable
            ? 'border-slate-200 opacity-70'
            : isDragging
              ? 'border-indigo-500 bg-indigo-50/40'
              : 'border-slate-300 hover:border-slate-400'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.txt"
          onChange={handleInputChange}
          className="hidden"
          disabled={storageUnavailable}
          aria-label="Select PDF, DOCX, or TXT documents"
        />

        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <Upload className="h-5 w-5" />
        </div>
        <h2 className="mt-3 text-sm font-semibold text-slate-900">
          Upload documents for processing
        </h2>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
          Select one or more <span className="font-medium text-slate-700">PDF</span>,{' '}
          <span className="font-medium text-slate-700">DOCX</span>, or{' '}
          <span className="font-medium text-slate-700">TXT</span> files up to{' '}
          <span className="font-medium text-slate-700">4 MB</span> each. New selections
          append to the pending queue without replacing existing files.
        </p>

        <div className="mt-4">
          <button
            type="button"
            disabled={storageUnavailable}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 shadow-xs transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5 text-indigo-600" />
            Choose files
          </button>
        </div>
      </div>

      {/* Validation / duplicate notices for the most recent selection */}
      {queueNotices.length > 0 && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-800"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <ul className="space-y-0.5">
              {queueNotices.map((notice) => (
                <li key={notice}>{notice}</li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            onClick={() => setQueueNotices([])}
            aria-label="Dismiss selection notices"
            className="shrink-0 rounded p-0.5 text-amber-600 hover:bg-amber-100 hover:text-amber-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Brief confirmation after committing a document to IndexedDB */}
      {lastSavedName && (
        <div
          role="status"
          className="flex items-center justify-between gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800"
        >
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <p className="truncate">
              <span className="font-semibold">{lastSavedName}</span> saved to browser
              storage. Open <span className="font-medium">Details</span> below to inspect
              its metadata.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLastSavedName(null)}
            aria-label="Dismiss save confirmation"
            className="shrink-0 rounded p-0.5 text-emerald-600 hover:bg-emerald-100 hover:text-emerald-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Pending upload queue */}
      {pendingQueue.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-700">
              Pending uploads{' '}
              <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {pendingQueue.length}
              </span>
            </h3>
            {isAnyProcessing && (
              <span className="text-[11px] text-slate-500">
                Processing one file at a time…
              </span>
            )}
          </div>

          <ul className="space-y-2" aria-label="Pending uploads">
            {pendingQueue.map((item) => {
              const isItemProcessing =
                item.status === 'ingesting' || item.status === 'saving';
              const isError = item.status === 'error';

              return (
                <li
                  key={item.id}
                  className={`rounded-xl border bg-white p-3.5 transition-colors ${
                    isError ? 'border-rose-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                          isError
                            ? 'bg-rose-50 text-rose-600'
                            : 'bg-slate-100 text-indigo-600'
                        }`}
                      >
                        <FileText className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-medium text-slate-900">
                            {item.file.name}
                          </p>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              item.status === 'ingesting' || item.status === 'saving'
                                ? 'border border-indigo-200 bg-indigo-50 text-indigo-700'
                                : isError
                                  ? 'border border-rose-200 bg-rose-50 text-rose-700'
                                  : 'border border-slate-200 bg-slate-50 text-slate-600'
                            }`}
                          >
                            {item.status === 'ingesting'
                              ? 'Processing…'
                              : item.status === 'saving'
                                ? 'Saving locally…'
                                : isError
                                  ? 'Failed'
                                  : 'Pending'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">
                          {formatFileSize(item.file.size)}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.id)}
                        disabled={isItemProcessing}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
                        aria-label={`Remove ${item.file.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleProcessItem(item)}
                        disabled={isAnyProcessing || storageUnavailable}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {item.status === 'ingesting' ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Processing…
                          </>
                        ) : item.status === 'saving' ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Saving…
                          </>
                        ) : isError ? (
                          <>
                            <RotateCcw className="h-3.5 w-3.5" />
                            Retry
                          </>
                        ) : (
                          <>
                            <Upload className="h-3.5 w-3.5" />
                            Process &amp; save
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {isError && item.errorMessage && (
                    <div
                      role="alert"
                      className="mt-2.5 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-700"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <p>{item.errorMessage}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
