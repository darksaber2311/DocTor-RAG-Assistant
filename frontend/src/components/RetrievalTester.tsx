import {
  AlertCircle,
  FileText,
  Loader2,
  Search,
  SearchX,
  Zap,
  RefreshCw,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  retrieveRelevantChunks,
  type RetrievalOutcome,
} from '../services/retrievalService';
import { ApiClientError, type RetrievedChunk } from '../types/api';
import { StorageError } from '../types/storage';

function formatPageBadge(chunk: RetrievedChunk): string | null {
  const { page_start, page_end } = chunk.metadata;
  if (typeof page_start !== 'number') {
    return null;
  }
  if (typeof page_end === 'number' && page_end !== page_start) {
    return `Pages ${page_start}–${page_end}`;
  }
  return `Page ${page_start}`;
}

export function RetrievalTester() {
  const { status: workspaceStatus, metadata } = useWorkspace();
  const [query, setQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<RetrievalOutcome | null>(null);

  const hasDocuments = Boolean(metadata && metadata.documentCount > 0);
  const isDisabled =
    isSearching || workspaceStatus === 'loading' || workspaceStatus === 'error';

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      setErrorMessage('Enter a question to search your saved documents.');
      return;
    }

    setIsSearching(true);
    setErrorMessage(null);
    setOutcome(null);

    try {
      const result = await retrieveRelevantChunks(trimmed);
      setOutcome(result);
    } catch (error) {
      if (error instanceof StorageError) {
        setErrorMessage(`Browser storage error: ${error.message}`);
      } else if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
      } else if (error instanceof Error && error.message.trim()) {
        setErrorMessage(error.message);
      } else {
        setErrorMessage('Unable to retrieve chunks. Please try again.');
      }
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <section
      aria-label="Document retrieval test"
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Retrieval test
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
            Query your saved workspace via FastAPI and in-memory ChromaDB to inspect
            matching chunks. No AI answer generation yet.
          </p>
        </div>
        <span className="rounded-full border border-indigo-100 bg-indigo-50 px-2.5 py-0.5 text-[10px] font-medium text-indigo-700">
          Phase 4 &middot; ChromaDB
        </span>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-2.5 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={isDisabled}
            placeholder={
              hasDocuments
                ? 'Ask a question to inspect matching chunks…'
                : 'Upload a document first to search…'
            }
            aria-label="Retrieval test question"
            className="w-full rounded-xl border border-slate-200 bg-slate-50/60 py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>
        <button
          type="submit"
          disabled={isDisabled || !query.trim()}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSearching ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Searching…
            </>
          ) : (
            <>
              <Search className="h-3.5 w-3.5" />
              Search chunks
            </>
          )}
        </button>
      </form>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs leading-relaxed text-rose-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{errorMessage}</p>
        </div>
      )}

      {outcome?.status === 'empty_workspace' && (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center">
          <SearchX className="mx-auto h-5 w-5 text-slate-400" />
          <p className="mt-2 text-xs font-semibold text-slate-700">
            No documents in workspace
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Upload and save at least one document before running retrieval.
          </p>
          <Link
            to="/documents"
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Go to Documents
          </Link>
        </div>
      )}

      {outcome?.status === 'empty_results' && (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center">
          <SearchX className="mx-auto h-5 w-5 text-slate-400" />
          <p className="mt-2 text-xs font-semibold text-slate-700">
            No matching chunks found
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Try rephrasing your question or uploading more relevant documents.
          </p>
        </div>
      )}

      {outcome?.status === 'ok' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
            <span className="font-semibold text-slate-700">
              {outcome.results.length} matching{' '}
              {outcome.results.length === 1 ? 'chunk' : 'chunks'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {outcome.recoveredFromCacheMiss ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
                  <RefreshCw className="h-3 w-3" />
                  Synced after cache miss
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                  <Zap className="h-3 w-3" />
                  Warm cache hit
                </span>
              )}
              <span>
                {outcome.chunkCount} indexed{' '}
                {outcome.chunkCount === 1 ? 'chunk' : 'chunks'}
              </span>
              {outcome.totalEndpointMs !== null && (
                <span>{Math.round(outcome.totalEndpointMs)} ms</span>
              )}
            </div>
          </div>

          <ul className="space-y-2.5" aria-label="Retrieved chunks">
            {outcome.results.map((chunk, idx) => {
              const pageBadge = formatPageBadge(chunk);
              const filename =
                typeof chunk.metadata.filename === 'string' &&
                chunk.metadata.filename.trim()
                  ? chunk.metadata.filename
                  : 'Unknown document';
              const chunkIndex =
                typeof chunk.metadata.chunk_index === 'number'
                  ? chunk.metadata.chunk_index
                  : null;

              return (
                <li
                  key={chunk.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
                >
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-semibold text-indigo-700">
                      {idx + 1}
                    </span>
                    <span className="inline-flex min-w-0 items-center gap-1 font-semibold text-slate-800">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                      <span className="truncate">{filename}</span>
                    </span>
                    {pageBadge && (
                      <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                        {pageBadge}
                      </span>
                    )}
                    {chunkIndex !== null && <span>Chunk #{chunkIndex + 1}</span>}
                    <span className="ml-auto font-mono text-[10px] text-slate-400">
                      dist {chunk.distance.toFixed(4)}
                    </span>
                  </div>
                  <p className="whitespace-pre-line text-xs leading-relaxed text-slate-700">
                    {chunk.text}
                  </p>
                  <p className="mt-2 truncate font-mono text-[10px] text-slate-400">
                    {chunk.id}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
