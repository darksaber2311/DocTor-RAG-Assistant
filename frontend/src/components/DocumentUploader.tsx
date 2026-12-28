import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Layers,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatFileSize } from '../services/ingestService';

function getExtensionLabel(filename: string): string {
  const dotIndex = filename.lastIndexOf('.');
  if (dotIndex === -1 || dotIndex === filename.length - 1) return 'FILE';
  return filename.slice(dotIndex + 1).toUpperCase().slice(0, 5);
}

interface DocumentUploaderProps {
  /** 'compact' is used inside the unified Workspace panel; 'default' is used on Documents page. */
  variant?: 'default' | 'compact';
}

export function DocumentUploader({ variant = 'default' }: DocumentUploaderProps) {
  const {
    status: workspaceStatus,
    pendingQueue,
    processingId,
    isBulkProcessing,
    bulkProgress,
    queueNotices,
    lastSavedName,
    addPendingFiles,
    removePendingFile,
    processPendingFile,
    processAllPendingFiles,
    dismissQueueNotices,
    dismissLastSaved,
  } = useWorkspace();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const isCompact = variant === 'compact';
  const isAnyProcessing = processingId !== null || isBulkProcessing;
  const storageUnavailable = workspaceStatus === 'error';
  const pendingReadyCount = pendingQueue.filter((item) => item.status === 'pending').length;

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    addPendingFiles(event.target.files);
    // Reset input value so the same file can be re-selected after removal or processing.
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (storageUnavailable) return;
    addPendingFiles(event.dataTransfer.files);
  };

  return (
    <div className={isCompact ? 'space-y-3.5' : 'space-y-4'}>
      {/* Dropzone card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!storageUnavailable) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border border-dashed transition-colors duration-150 ${
          isCompact
            ? 'bg-parchment/55 px-4 py-4 sm:px-5'
            : 'rounded-2xl bg-ivory p-6 text-center shadow-xs sm:p-9'
        } ${
          storageUnavailable
            ? 'border-border opacity-70'
            : isDragging
              ? 'border-accent bg-accent-soft ring-2 ring-accent-ring'
              : 'border-border-strong hover:border-accent-secondary hover:bg-parchment/75'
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

        {isCompact ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent ring-1 ring-inset ring-border">
                <Upload className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-ink">
                  Add documents to this workspace
                </p>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Drag &amp; drop or select PDF, DOCX, or TXT files (up to 4 MB each).
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={storageUnavailable}
              onClick={() => inputRef.current?.click()}
              className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-ink-on-accent shadow-xs transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Upload files
            </button>
          </div>
        ) : (
          <>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-accent-soft text-accent ring-1 ring-inset ring-border">
              <Upload className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="mt-3.5 text-[15px] font-semibold tracking-tight text-ink">
              Upload documents for processing
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-ink-secondary">
              Drag and drop files here, or browse from your device. New selections
              append to the pending queue without replacing existing files.
            </p>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              <span className="rounded-md border border-border bg-beige/80 px-2 py-0.5 text-ink-secondary">
                PDF
              </span>
              <span className="rounded-md border border-border bg-beige/80 px-2 py-0.5 text-ink-secondary">
                DOCX
              </span>
              <span className="rounded-md border border-border bg-beige/80 px-2 py-0.5 text-ink-secondary">
                TXT
              </span>
              <span className="rounded-md border border-border bg-parchment px-2 py-0.5 normal-case tracking-normal text-ink-muted">
                Up to 4 MB each
              </span>
            </div>

            <div className="mt-5">
              <button
                type="button"
                disabled={storageUnavailable}
                onClick={() => inputRef.current?.click()}
                className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-border bg-parchment px-4 py-2 text-xs font-semibold text-ink shadow-xs transition-colors duration-150 hover:border-border-strong hover:bg-sand disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FileText className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                Choose files
              </button>
            </div>
          </>
        )}
      </div>

      {/* Validation / duplicate notices for the most recent selection */}
      {queueNotices.length > 0 && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2.5 rounded-xl border border-ochre-border bg-ochre-soft px-4 py-3 text-xs leading-relaxed text-ochre-text"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-ochre" aria-hidden="true" />
            <ul className="space-y-0.5">
              {queueNotices.map((notice) => (
                <li key={notice} className="break-words">{notice}</li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            onClick={dismissQueueNotices}
            aria-label="Dismiss selection notices"
            className="shrink-0 rounded p-1 text-ochre transition-colors hover:bg-sand hover:text-ochre-text"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Brief confirmation after committing a document to IndexedDB */}
      {lastSavedName && (
        <div
          role="status"
          className="flex items-center justify-between gap-2.5 rounded-xl border border-sage-border bg-sage-soft px-4 py-2.5 text-xs text-sage-text"
        >
          <div className="flex min-w-0 items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-sage" aria-hidden="true" />
            <p className="break-words leading-relaxed">
              {isCompact ? (
                <>
                  <span className="font-semibold">{lastSavedName}</span> processed and
                  ready for questions below.
                </>
              ) : (
                <>
                  <span className="font-semibold">{lastSavedName}</span> saved to browser
                  storage. Open <span className="font-medium">Details</span> below to inspect
                  its metadata.
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={dismissLastSaved}
            aria-label="Dismiss save confirmation"
            className="shrink-0 rounded p-1 text-sage transition-colors hover:bg-sand hover:text-sage-text"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Pending / processing / failed upload queue */}
      {pendingQueue.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-xs font-semibold text-ink">
              Pending processing
              <span className="rounded-full border border-border bg-beige px-2 py-0.5 text-[11px] font-semibold tabular-nums text-ink-secondary">
                {pendingQueue.length}
              </span>
            </h3>

            <div className="flex flex-wrap items-center gap-2.5">
              {isBulkProcessing && bulkProgress ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] tabular-nums text-ink-secondary">
                  <Loader2 className="h-3 w-3 animate-spin text-accent" aria-hidden="true" />
                  Processing {Math.min(bulkProgress.completed + 1, bulkProgress.total)} of{' '}
                  {bulkProgress.total}…
                </span>
              ) : isAnyProcessing ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
                  <Loader2 className="h-3 w-3 animate-spin text-accent" aria-hidden="true" />
                  Processing one file at a time…
                </span>
              ) : null}

              {pendingReadyCount > 1 && (
                <button
                  type="button"
                  onClick={() => void processAllPendingFiles()}
                  disabled={isAnyProcessing || storageUnavailable}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-ink-on-accent shadow-xs transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  Process all ({pendingReadyCount})
                </button>
              )}
            </div>
          </div>

          <ul className="space-y-2" aria-label="Pending uploads">
            {pendingQueue.map((item) => {
              const isItemProcessing =
                item.status === 'ingesting' || item.status === 'saving';
              const isError = item.status === 'error';
              const extLabel = getExtensionLabel(item.file.name);

              return (
                <li
                  key={item.id}
                  className={`rounded-xl border transition-colors duration-150 ${
                    isCompact ? 'bg-parchment/55 p-3' : 'bg-ivory p-4 shadow-xs'
                  } ${
                    isError ? 'border-terracotta-border' : 'border-border'
                  }`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold tracking-wider ring-1 ring-inset ${
                          isError
                            ? 'bg-terracotta-soft text-terracotta-text ring-terracotta-border'
                            : 'bg-beige text-accent-text ring-border/80'
                        }`}
                        aria-hidden="true"
                      >
                        {extLabel}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-[13px] font-medium text-ink">
                            {item.file.name}
                          </p>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              isItemProcessing
                                ? 'border border-border bg-accent-soft text-accent-text'
                                : isError
                                  ? 'border border-terracotta-border bg-terracotta-soft text-terracotta-text'
                                  : 'border border-ochre-border bg-ochre-soft text-ochre-text'
                            }`}
                          >
                            {isItemProcessing && (
                              <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                            )}
                            {isError && (
                              <AlertCircle className="h-2.5 w-2.5 text-terracotta" aria-hidden="true" />
                            )}
                            {item.status === 'ingesting'
                              ? 'Processing…'
                              : item.status === 'saving'
                                ? 'Saving locally…'
                                : isError
                                  ? 'Failed'
                                  : 'Pending'}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs tabular-nums text-ink-muted">
                          {extLabel} &middot; {formatFileSize(item.file.size)}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => removePendingFile(item.id)}
                        disabled={isItemProcessing}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-ivory px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:bg-sand hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                        aria-label={`Remove ${item.file.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => void processPendingFile(item.id)}
                        disabled={isAnyProcessing || storageUnavailable}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-ink-on-accent shadow-xs transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {item.status === 'ingesting' ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            Processing…
                          </>
                        ) : item.status === 'saving' ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            Saving…
                          </>
                        ) : isError ? (
                          <>
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            Retry
                          </>
                        ) : (
                          <>
                            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                            Process &amp; save
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {isError && item.errorMessage && (
                    <div
                      role="alert"
                      className="mt-2.5 flex items-start gap-2 rounded-lg border border-terracotta-border bg-terracotta-soft px-3 py-2 text-xs leading-relaxed text-terracotta-text"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-terracotta" aria-hidden="true" />
                      <p className="break-words">{item.errorMessage}</p>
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
