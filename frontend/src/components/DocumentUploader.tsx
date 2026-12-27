import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  FileText,
  Loader2,
  Trash2,
  Upload,
} from 'lucide-react';
import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  formatFileSize,
  ingestDocumentFile,
  validateSelectedFile,
} from '../services/ingestService';
import { ApiClientError, type IngestResponse } from '../types/api';
import { StorageError } from '../types/storage';

const PREVIEW_CHUNK_LIMIT = 5;

type ProcessingPhase = 'idle' | 'ingesting' | 'saving';

export function DocumentUploader() {
  const { saveDocument, status: workspaceStatus } = useWorkspace();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [phase, setPhase] = useState<ProcessingPhase>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<IngestResponse | null>(null);
  const [showAllChunks, setShowAllChunks] = useState(false);

  const isProcessing = phase !== 'idle';
  const storageUnavailable = workspaceStatus === 'error';

  const handleFileSelection = (file: File | null) => {
    setErrorMessage(null);
    setResult(null);
    setShowAllChunks(false);

    if (!file) {
      setSelectedFile(null);
      return;
    }

    const validationError = validateSelectedFile(file);
    if (validationError) {
      setSelectedFile(null);
      setErrorMessage(validationError);
      return;
    }

    setSelectedFile(file);
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    handleFileSelection(file);
    // Reset input value so the same file can be re-selected after removal.
    event.target.value = '';
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (isProcessing) return;
    const file = event.dataTransfer.files?.[0] ?? null;
    handleFileSelection(file);
  };

  const handleRemoveFile = () => {
    setSelectedFile(null);
    setErrorMessage(null);
    setResult(null);
    setShowAllChunks(false);
  };

  const handleProcess = async () => {
    if (!selectedFile || isProcessing || storageUnavailable) return;
    setPhase('ingesting');
    setErrorMessage(null);
    setResult(null);

    try {
      const response = await ingestDocumentFile(selectedFile, {
        embeddingEncoding: 'base64_f16',
      });

      setPhase('saving');
      await saveDocument(response, selectedFile);

      // Only show success state after the IndexedDB transaction commits cleanly.
      setResult(response);
      setShowAllChunks(false);
      setSelectedFile(null);
    } catch (error) {
      let message = 'Unable to process the document. Please try again.';
      if (error instanceof StorageError) {
        message = `Document was processed, but saving to browser storage failed: ${error.message}`;
      } else if (error instanceof ApiClientError) {
        message = error.message;
      }
      setErrorMessage(message);
    } finally {
      setPhase('idle');
    }
  };

  const displayedChunks = result
    ? showAllChunks
      ? result.chunks
      : result.chunks.slice(0, PREVIEW_CHUNK_LIMIT)
    : [];

  return (
    <div className="space-y-5">
      {/* Dropzone card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isProcessing && !storageUnavailable) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          if (storageUnavailable) {
            e.preventDefault();
            setIsDragging(false);
            return;
          }
          handleDrop(e);
        }}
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
          accept=".pdf,.docx,.txt"
          onChange={handleInputChange}
          className="hidden"
          disabled={isProcessing || storageUnavailable}
          aria-label="Select a PDF, DOCX, or TXT document"
        />

        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <Upload className="h-5 w-5" />
        </div>
        <h2 className="mt-3 text-sm font-semibold text-slate-900">
          Upload a document for processing
        </h2>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
          Select a <span className="font-medium text-slate-700">PDF</span>,{' '}
          <span className="font-medium text-slate-700">DOCX</span>, or{' '}
          <span className="font-medium text-slate-700">TXT</span> file up to{' '}
          <span className="font-medium text-slate-700">4 MB</span>. Scanned image-only
          PDFs require OCR and are not supported yet.
        </p>

        <div className="mt-4">
          <button
            type="button"
            disabled={isProcessing || storageUnavailable}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 shadow-xs transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5 text-indigo-600" />
            Choose file
          </button>
        </div>
      </div>

      {/* Selected file bar */}
      {selectedFile && (
        <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-indigo-600">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-900">
                {selectedFile.name}
              </p>
              <p className="text-xs text-slate-500">
                {formatFileSize(selectedFile.size)}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleRemoveFile}
              disabled={isProcessing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label="Remove selected file"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </button>
            <button
              type="button"
              onClick={() => void handleProcess()}
              disabled={isProcessing}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {phase === 'ingesting' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Processing…
                </>
              ) : phase === 'saving' ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving locally…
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
      )}

      {/* Error banner */}
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs leading-relaxed text-rose-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{errorMessage}</p>
        </div>
      )}

      {/* Processing results */}
      {result && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Document processed &amp; saved
              </h3>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-medium text-emerald-700">
              <Database className="h-3 w-3" />
              Saved in browser (IndexedDB)
            </span>
          </div>

          {/* Summary stats */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">Extracted text</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {result.extraction.cleaned_char_count.toLocaleString()} chars
              </p>
              <p className="text-[10px] text-slate-400">
                {result.extraction.word_count.toLocaleString()} words
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">Chunks created</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {result.chunk_count}
              </p>
              <p className="text-[10px] text-slate-400">
                Avg {Math.round(result.avg_chunk_chars)} chars
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">Embeddings</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {result.embedding_dimension}-dim
              </p>
              <p className="text-[10px] text-slate-400">{result.embedding_encoding}</p>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <p className="text-[11px] font-medium text-slate-500">
                {result.extraction.total_pages !== null ? 'Pages' : 'Processing time'}
              </p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {result.extraction.total_pages !== null
                  ? `${result.extraction.pages_with_text ?? 0} / ${result.extraction.total_pages}`
                  : `${Math.round(result.timings_ms.total_endpoint_ms ?? 0)} ms`}
              </p>
              <p className="text-[10px] text-slate-400">
                {result.extraction.total_pages !== null
                  ? `${Math.round(result.timings_ms.total_endpoint_ms ?? 0)} ms`
                  : result.document.file_type.toUpperCase()}
              </p>
            </div>
          </div>

          {result.extraction.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-800">
              {result.extraction.warnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </div>
          )}

          {/* Chunk preview */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Chunk preview ({displayedChunks.length} of {result.chunk_count})
              </h4>
              {result.chunks.length > PREVIEW_CHUNK_LIMIT && (
                <button
                  type="button"
                  onClick={() => setShowAllChunks((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
                >
                  {showAllChunks ? (
                    <>
                      Show less <ChevronUp className="h-3.5 w-3.5" />
                    </>
                  ) : (
                    <>
                      Show all {result.chunk_count} <ChevronDown className="h-3.5 w-3.5" />
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="space-y-2">
              {displayedChunks.map((chunk) => {
                const { chunk_index, char_count, page_start, page_end } = chunk.metadata;
                const pageLabel =
                  page_start !== undefined
                    ? page_end !== undefined && page_end !== page_start
                      ? `Pages ${page_start}–${page_end}`
                      : `Page ${page_start}`
                    : null;

                return (
                  <div
                    key={chunk.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                  >
                    <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span className="font-semibold text-slate-700">
                        Chunk #{chunk_index + 1}
                      </span>
                      {pageLabel && (
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                          {pageLabel}
                        </span>
                      )}
                      <span>{char_count} chars</span>
                      <span className="truncate font-mono text-[10px] text-slate-400">
                        {chunk.id}
                      </span>
                    </div>
                    <p className="whitespace-pre-line text-xs leading-relaxed text-slate-600">
                      {chunk.text}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
