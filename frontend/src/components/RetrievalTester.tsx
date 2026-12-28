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
      className="space-y-4 rounded-2xl border border-border bg-ivory p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">
            Retrieval test
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
            Query your saved workspace via FastAPI and in-memory ChromaDB to inspect
            matching chunks directly.
          </p>
        </div>
        <span className="rounded-full border border-border bg-accent-soft px-2.5 py-0.5 text-[10px] font-medium text-accent-text">
          ChromaDB
        </span>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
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
            className="min-h-[42px] w-full rounded-xl border border-border bg-parchment py-2.5 pl-10 pr-4 text-sm text-ink transition-colors placeholder:text-ink-muted focus:border-accent-secondary focus:bg-ivory focus:outline-none focus:ring-2 focus:ring-accent-ring disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>
        <button
          type="submit"
          disabled={isDisabled || !query.trim()}
          className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-ink-on-accent shadow-xs transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSearching ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Searching…
            </>
          ) : (
            <>
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              Search chunks
            </>
          )}
        </button>
      </form>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-terracotta-border bg-terracotta-soft px-4 py-3 text-xs leading-relaxed text-terracotta-text"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" aria-hidden="true" />
          <p className="break-words">{errorMessage}</p>
        </div>
      )}

      {outcome?.status === 'empty_workspace' && (
        <div className="rounded-xl border border-dashed border-border-strong bg-parchment/60 px-4 py-7 text-center">
          <SearchX className="mx-auto h-5 w-5 text-ink-muted" aria-hidden="true" />
          <p className="mt-2.5 text-xs font-semibold text-ink">
            No documents in workspace
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Upload and save at least one document before running retrieval.
          </p>
          <Link
            to="/documents"
            className="mt-3.5 inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-ivory px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-sand"
          >
            Go to Documents
          </Link>
        </div>
      )}

      {outcome?.status === 'empty_results' && (
        <div className="rounded-xl border border-dashed border-border-strong bg-parchment/60 px-4 py-7 text-center">
          <SearchX className="mx-auto h-5 w-5 text-ink-muted" aria-hidden="true" />
          <p className="mt-2.5 text-xs font-semibold text-ink">
            No matching chunks found
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Try rephrasing your question or uploading more relevant documents.
          </p>
        </div>
      )}

      {outcome?.status === 'ok' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 pt-3 text-[11px] tabular-nums text-ink-muted">
            <span className="font-semibold text-ink">
              {outcome.results.length} matching{' '}
              {outcome.results.length === 1 ? 'chunk' : 'chunks'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {outcome.recoveredFromCacheMiss ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-ochre-border bg-ochre-soft px-2 py-0.5 font-medium text-ochre-text">
                  <RefreshCw className="h-3 w-3 text-ochre" aria-hidden="true" />
                  Synced after cache miss
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-sage-border bg-sage-soft px-2 py-0.5 font-medium text-sage-text">
                  <Zap className="h-3 w-3 text-sage" aria-hidden="true" />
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
                  className="rounded-xl border border-border border-l-2 border-l-accent-secondary bg-parchment/70 p-4"
                >
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sand text-[10px] font-semibold tabular-nums text-accent-text">
                      {idx + 1}
                    </span>
                    <span className="inline-flex min-w-0 items-center gap-1 font-semibold text-ink">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                      <span className="truncate">{filename}</span>
                    </span>
                    {pageBadge && (
                      <span className="rounded-md bg-accent-soft px-1.5 py-0.5 font-medium tabular-nums text-accent-text">
                        {pageBadge}
                      </span>
                    )}
                    {chunkIndex !== null && (
                      <span className="tabular-nums">Chunk #{chunkIndex + 1}</span>
                    )}
                    <span className="ml-auto rounded-md bg-ivory px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink-muted">
                      dist {chunk.distance.toFixed(4)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-secondary">
                    {chunk.text}
                  </p>
                  <p className="mt-2.5 truncate border-t border-border/60 pt-2 font-mono text-[10px] text-ink-muted">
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
