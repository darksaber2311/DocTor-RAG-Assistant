import {
  AlertCircle,
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronUp,
  FileText,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  User,
  Zap,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useConversations } from '../context/ConversationContext';
import { useWorkspace } from '../context/WorkspaceContext';
import type { CitationRecord } from '../types/api';

function formatCitationPages(citation: CitationRecord): string | null {
  if (citation.page_start === null) {
    return null;
  }
  if (
    citation.page_end !== null &&
    citation.page_end !== citation.page_start
  ) {
    return `Pages ${citation.page_start}–${citation.page_end}`;
  }
  return `Page ${citation.page_start}`;
}

function CitationList({ citations }: { citations: CitationRecord[] }) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  if (citations.length === 0) {
    return null;
  }

  return (
    <div className="mt-3 space-y-2 border-t border-slate-200/70 pt-3">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
        Sources ({citations.length})
      </p>
      <div className="flex flex-wrap gap-1.5">
        {citations.map((citation) => {
          const key = `${citation.source_number}:${citation.chunk_id}`;
          const isOpen = expandedKey === key;
          const pageLabel = formatCitationPages(citation);

          return (
            <button
              key={key}
              type="button"
              onClick={() => setExpandedKey(isOpen ? null : key)}
              aria-expanded={isOpen}
              className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors ${
                isOpen
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[9px] font-bold text-indigo-700">
                {citation.source_number}
              </span>
              <FileText className="h-3 w-3 shrink-0 text-indigo-500" />
              <span className="truncate max-w-[160px]">{citation.filename}</span>
              {pageLabel && (
                <span className="shrink-0 text-[10px] text-slate-500">
                  {pageLabel}
                </span>
              )}
              {isOpen ? (
                <ChevronUp className="h-3 w-3 shrink-0 text-slate-400" />
              ) : (
                <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
              )}
            </button>
          );
        })}
      </div>

      {citations.map((citation) => {
        const key = `${citation.source_number}:${citation.chunk_id}`;
        if (expandedKey !== key) return null;
        const pageLabel = formatCitationPages(citation);

        return (
          <div
            key={`${key}-panel`}
            className="rounded-xl border border-indigo-100 bg-white p-3 text-xs"
          >
            <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span className="font-semibold text-slate-800">
                Source {citation.source_number}: {citation.filename}
              </span>
              {pageLabel && (
                <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                  {pageLabel}
                </span>
              )}
              <span className="ml-auto font-mono text-[10px] text-slate-400">
                dist {citation.distance.toFixed(4)}
              </span>
            </div>
            <p className="whitespace-pre-line text-xs leading-relaxed text-slate-700">
              {citation.text}
            </p>
            <p className="mt-2 truncate font-mono text-[10px] text-slate-400">
              {citation.chunk_id}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function ChatWorkspace() {
  const { status: workspaceStatus, metadata } = useWorkspace();
  const {
    conversations,
    activeMessages,
    isGenerating,
    chatError,
    startNewConversation,
    sendQuestion,
    clearChatError,
  } = useConversations();
  const [question, setQuestion] = useState('');

  const hasDocuments = Boolean(metadata && metadata.documentCount > 0);
  const inputDisabled =
    isGenerating || workspaceStatus === 'loading' || workspaceStatus === 'error';

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed) return;
    const sent = await sendQuestion(trimmed);
    if (sent) {
      setQuestion('');
    }
  };

  return (
    <section
      aria-label="Document assistant chat"
      className="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-xs"
    >
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Ask your documents
            </h2>
            <p className="text-[11px] text-slate-500">
              Grounded answers from ChromaDB retrieval + Gemini
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {conversations.length > 0 && (
            <Link
              to="/history"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <History className="h-3.5 w-3.5" />
              History
            </Link>
          )}
          <button
            type="button"
            onClick={startNewConversation}
            disabled={isGenerating || activeMessages.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            New chat
          </button>
        </div>
      </div>

      {/* Messages area */}
      <div className="space-y-4 px-5 py-5">
        {activeMessages.length === 0 && !isGenerating && (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-5 py-8 text-center">
            <Bot className="mx-auto h-6 w-6 text-indigo-500" />
            <p className="mt-2.5 text-sm font-semibold text-slate-900">
              {hasDocuments
                ? 'Start a grounded conversation'
                : 'Upload documents to begin'}
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
              {hasDocuments
                ? 'Ask a question below. DocTor retrieves matching passages from ChromaDB and generates a cited answer using only your uploaded documents.'
                : 'Add PDF, DOCX, or TXT files on the Documents page, then return here to ask questions with source citations.'}
            </p>
          </div>
        )}

        {activeMessages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={msg.id}
              className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              {!isUser && (
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                  <Bot className="h-3.5 w-3.5" />
                </div>
              )}

              <div
                className={`min-w-0 max-w-[88%] rounded-2xl px-4 py-3 text-xs leading-relaxed sm:max-w-[82%] ${
                  isUser
                    ? 'bg-indigo-600 text-white'
                    : 'border border-slate-200 bg-slate-50/80 text-slate-800'
                }`}
              >
                {!isUser && msg.insufficientContext && (
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-amber-700">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Insufficient context in uploaded documents
                  </div>
                )}

                <p className="whitespace-pre-line">{msg.content}</p>

                {!isUser && msg.citations.length > 0 && (
                  <CitationList citations={msg.citations} />
                )}

                {!isUser && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                    {msg.recoveredFromCacheMiss ? (
                      <span className="inline-flex items-center gap-1 text-amber-600">
                        <RefreshCw className="h-2.5 w-2.5" />
                        Synced after cache miss
                      </span>
                    ) : msg.cacheHit ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600">
                        <Zap className="h-2.5 w-2.5" />
                        Warm cache hit
                      </span>
                    ) : null}
                    {msg.modelName && <span>{msg.modelName}</span>}
                    {typeof msg.totalEndpointMs === 'number' && (
                      <span>{Math.round(msg.totalEndpointMs)} ms</span>
                    )}
                  </div>
                )}
              </div>

              {isUser && (
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-700">
                  <User className="h-3.5 w-3.5" />
                </div>
              )}
            </div>
          );
        })}

        {isGenerating && (
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
              <Bot className="h-3.5 w-3.5" />
            </div>
            <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
              Searching documents &amp; generating answer…
            </div>
          </div>
        )}

        {chatError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs leading-relaxed text-rose-700"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{chatError}</p>
            </div>
            <button
              type="button"
              onClick={clearChatError}
              className="shrink-0 text-[11px] font-medium underline hover:text-rose-900"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Input form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex flex-col gap-2.5 border-t border-slate-100 bg-slate-50/60 p-4 sm:flex-row"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={inputDisabled}
          placeholder={
            hasDocuments
              ? 'Ask a question about your uploaded documents…'
              : 'Upload a document first to ask questions…'
          }
          aria-label="Ask a question about your documents"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={inputDisabled || !question.trim()}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isGenerating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Generating…
            </>
          ) : (
            <>
              <Send className="h-3.5 w-3.5" />
              Send
            </>
          )}
        </button>
      </form>
    </section>
  );
}
