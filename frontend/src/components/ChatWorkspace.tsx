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
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import { useConversations } from '../context/ConversationContext';
import { useWorkspace } from '../context/WorkspaceContext';
import type { CitationRecord } from '../types/api';
import type { StoredMessage } from '../types/storage';
import {
  formatCitationPageRange,
  MarkdownMessage,
  normalizeCitations,
} from './MarkdownMessage';

function formatCitationDistance(distance: unknown): string | null {
  if (typeof distance !== 'number' || !Number.isFinite(distance)) {
    return null;
  }
  return `dist ${distance.toFixed(4)}`;
}

interface ContentSegment {
  type: 'text' | 'code';
  value: string;
  language?: string;
}

function splitMessageSegments(content: string): ContentSegment[] {
  const segments: ContentSegment[] = [];
  const fencePattern = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = fencePattern.exec(content);

  while (match !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: content.slice(lastIndex, match.index) });
    }
    segments.push({
      type: 'code',
      language: match[1] || undefined,
      value: match[2].replace(/\n$/, ''),
    });
    lastIndex = match.index + match[0].length;
    match = fencePattern.exec(content);
  }

  if (lastIndex < content.length) {
    segments.push({ type: 'text', value: content.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: content }];
}

function MessageContent({
  content,
  isUser,
}: {
  content: string;
  isUser: boolean;
}) {
  const segments = splitMessageSegments(content);

  return (
    <div className="space-y-2.5 text-sm leading-relaxed">
      {segments.map((segment, index) => {
        if (segment.type === 'code') {
          return (
            <div
              key={`code-${index}`}
              className={`overflow-hidden rounded-xl border ${
                isUser
                  ? 'border-ink-on-accent/20 bg-scrim/20 text-ink-on-accent'
                  : 'border-border bg-ivory text-ink'
              }`}
            >
              {segment.language && (
                <div
                  className={`border-b px-3 py-1 text-[10px] font-semibold uppercase tracking-wider ${
                    isUser
                      ? 'border-ink-on-accent/15 text-ink-on-accent/80'
                      : 'border-border bg-beige/65 text-ink-muted'
                  }`}
                >
                  {segment.language}
                </div>
              )}
              <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
                <code>{segment.value}</code>
              </pre>
            </div>
          );
        }

        const trimmedEdges =
          segments.length > 1 ? segment.value.replace(/^\n+|\n+$/g, '') : segment.value;
        if (!trimmedEdges) return null;

        return (
          <p key={`text-${index}`} className="whitespace-pre-wrap break-words">
            {trimmedEdges}
          </p>
        );
      })}
    </div>
  );
}

function CitationList({
  citations,
  expandedKey,
  onToggleKey,
  excerptPanelRef,
  getPanelId,
}: {
  citations: CitationRecord[];
  expandedKey: string | null;
  onToggleKey: (key: string) => void;
  excerptPanelRef: RefObject<HTMLDivElement>;
  getPanelId: (sourceNumber: number) => string;
}) {
  if (citations.length === 0) {
    return null;
  }

  return (
    <div className="mt-5 space-y-2 border-t border-border/75 pt-3">
      <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-ink-muted">
        Sources ({citations.length})
      </p>
      <div className="flex flex-wrap gap-1.5">
        {citations.map((citation) => {
          const key = `${citation.source_number}:${citation.chunk_id}`;
          const isOpen = expandedKey === key;
          const pageLabel = formatCitationPageRange(citation);
          const panelId = getPanelId(citation.source_number);

          return (
            <button
              key={key}
              type="button"
              onClick={() => onToggleKey(key)}
              aria-expanded={isOpen}
              aria-controls={isOpen ? panelId : undefined}
              className={`inline-flex min-h-[30px] max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-secondary ${
                isOpen
                  ? 'border-accent-secondary bg-accent-soft text-accent-text'
                  : 'border-border/90 bg-beige/70 text-ink-secondary hover:border-border-strong hover:bg-sand hover:text-accent-text'
              }`}
            >
              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-parchment text-[9.5px] font-semibold tabular-nums text-ink-secondary ring-1 ring-inset ring-border/80">
                {citation.source_number}
              </span>
              <FileText className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden="true" />
              <span className="max-w-[155px] truncate sm:max-w-[220px]">
                {citation.filename}
              </span>
              {pageLabel && (
                <span className="shrink-0 text-[10px] tabular-nums text-ink-muted">
                  {pageLabel}
                </span>
              )}
              {isOpen ? (
                <ChevronUp className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>

      {citations.map((citation) => {
        const key = `${citation.source_number}:${citation.chunk_id}`;
        if (expandedKey !== key) return null;
        const pageLabel = formatCitationPageRange(citation);
        const distanceLabel = formatCitationDistance(citation.distance);
        const panelId = getPanelId(citation.source_number);

        return (
          <div
            key={`${key}-panel`}
            id={panelId}
            role="region"
            aria-label={`Source ${citation.source_number} excerpt from ${citation.filename}`}
            ref={excerptPanelRef}
            className="mt-2 rounded-lg border border-border border-l-2 border-l-accent-secondary bg-ivory p-3.5 text-xs"
          >
            <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
              <span className="font-semibold text-ink break-words">
                Source {citation.source_number}: {citation.filename}
              </span>
              {pageLabel && (
                <span className="rounded bg-accent-soft px-1.5 py-0.5 font-medium tabular-nums text-accent-text">
                  {pageLabel}
                </span>
              )}
              {distanceLabel && (
                <span className="ml-auto rounded bg-parchment px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink-muted">
                  {distanceLabel}
                </span>
              )}
            </div>
            <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-secondary">
              {citation.text}
            </p>
            <p className="mt-2.5 truncate border-t border-border/60 pt-2 font-mono text-[10px] text-ink-muted">
              {citation.chunk_id}
            </p>
          </div>
        );
      })}
    </div>
  );
}

const AssistantMessageBubble = memo(function AssistantMessageBubble({
  msg,
}: {
  msg: StoredMessage;
}) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const excerptPanelRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollKeyRef = useRef<string | null>(null);
  const instanceId = useId();

  // Deduplicate/validate once with first-wins semantics so inline badges, footer pills, and excerpts match.
  const safeCitations = useMemo(
    () => normalizeCitations(msg.citations),
    [msg.citations],
  );

  const activeCitation = expandedKey
    ? safeCitations.find((c) => `${c.source_number}:${c.chunk_id}` === expandedKey)
    : undefined;

  const getPanelId = useCallback(
    (sourceNumber: number) => `${instanceId}-excerpt-${sourceNumber}`,
    [instanceId],
  );

  const handleToggleKey = useCallback((key: string) => {
    pendingScrollKeyRef.current = null;
    setExpandedKey((prev) => (prev === key ? null : key));
  }, []);

  const handleSelectInlineCitation = useCallback(
    (sourceNumber: number) => {
      const target = safeCitations.find((c) => c.source_number === sourceNumber);
      if (!target) return;
      const key = `${target.source_number}:${target.chunk_id}`;
      setExpandedKey((prev) => {
        const willOpen = prev !== key;
        pendingScrollKeyRef.current = willOpen ? key : null;
        return willOpen ? key : null;
      });
    },
    [safeCitations],
  );

  // Scroll only after React commits the expanded excerpt panel, honoring prefers-reduced-motion.
  useEffect(() => {
    if (!expandedKey || pendingScrollKeyRef.current !== expandedKey) return;
    pendingScrollKeyRef.current = null;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    excerptPanelRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'nearest',
    });
  }, [expandedKey]);

  return (
    <div className="flex justify-start gap-2.5 sm:gap-3">
      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-ink-on-accent shadow-xs">
        <Bot className="h-3.5 w-3.5" aria-hidden="true" />
      </div>

      <div className="min-w-0 max-w-[94%] rounded-2xl rounded-tl-sm border border-border bg-parchment/65 px-4 py-3.5 text-ink sm:max-w-[90%] sm:px-6 sm:py-4">
        {msg.insufficientContext && (
          <div className="mb-3 flex items-center gap-1.5 rounded-lg border border-ochre-border bg-ochre-soft px-2.5 py-1.5 text-[11px] font-medium text-ochre-text">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-ochre" aria-hidden="true" />
            Insufficient context in uploaded documents
          </div>
        )}

        <MarkdownMessage
          content={msg.content}
          citations={safeCitations}
          activeSourceNumber={activeCitation?.source_number ?? null}
          onSelectCitation={handleSelectInlineCitation}
          getExcerptPanelId={getPanelId}
        />

        {safeCitations.length > 0 && (
          <CitationList
            citations={safeCitations}
            expandedKey={expandedKey}
            onToggleKey={handleToggleKey}
            excerptPanelRef={excerptPanelRef}
            getPanelId={getPanelId}
          />
        )}

        {(msg.recoveredFromCacheMiss ||
          msg.cacheHit ||
          msg.modelName ||
          typeof msg.totalEndpointMs === 'number') && (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/55 pt-2 text-[10px] font-medium text-ink-muted">
            {msg.recoveredFromCacheMiss ? (
              <span className="inline-flex items-center gap-1 text-ochre-text">
                <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
                Synced after cache miss
              </span>
            ) : msg.cacheHit ? (
              <span className="inline-flex items-center gap-1 text-sage-text">
                <Zap className="h-2.5 w-2.5" aria-hidden="true" />
                Warm cache hit
              </span>
            ) : null}
            {msg.modelName && <span>{msg.modelName}</span>}
            {typeof msg.totalEndpointMs === 'number' && Number.isFinite(msg.totalEndpointMs) && (
              <span className="tabular-nums">
                {Math.round(msg.totalEndpointMs)} ms
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export function ChatWorkspace() {
  const { status: workspaceStatus, metadata, pendingQueue } = useWorkspace();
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
  const hasPendingDocuments = pendingQueue.length > 0;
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
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-ivory shadow-xs"
    >
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-ivory px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent ring-1 ring-inset ring-border">
            <Bot className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight text-ink">
              Ask your documents
            </h2>
            <p className="text-xs leading-snug text-ink-muted">
              Grounded answers from ChromaDB + Gemini
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {conversations.length > 0 && (
            <Link
              to="/history"
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-ivory px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:bg-sand hover:text-ink"
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              History
            </Link>
          )}
          <button
            type="button"
            onClick={startNewConversation}
            disabled={isGenerating || activeMessages.length === 0}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-ivory px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-150 hover:border-border-strong hover:bg-sand disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New chat
          </button>
        </div>
      </div>

      {/* Messages area */}
      <div className="space-y-5 px-4 py-5 sm:px-6">
        {activeMessages.length === 0 && !isGenerating && (
          <div className="rounded-xl border border-dashed border-border-strong bg-parchment/60 px-6 py-7 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent ring-1 ring-inset ring-border">
              <Bot className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="mt-3.5 text-sm font-semibold text-ink">
              {hasDocuments
                ? 'Start a grounded conversation'
                : hasPendingDocuments
                  ? 'Process your uploaded documents first'
                  : 'Upload & process documents to begin'}
            </p>
            <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-ink-secondary">
              {hasDocuments
                ? 'Ask a question below. DocTor retrieves matching passages from ChromaDB and generates a cited answer using only your uploaded documents.'
                : hasPendingDocuments
                  ? 'Select Process & save or Process all above before asking document-specific questions.'
                  : 'Upload PDF, DOCX, or TXT files above and process them to ask questions with source citations.'}
            </p>
          </div>
        )}

        {activeMessages.map((msg) => {
          if (msg.role === 'assistant') {
            return <AssistantMessageBubble key={msg.id} msg={msg} />;
          }

          return (
            <div
              key={msg.id}
              className="flex justify-end gap-2.5 sm:gap-3"
            >
              <div className="min-w-0 max-w-[88%] rounded-2xl rounded-tr-sm bg-accent px-4 py-3 text-ink-on-accent shadow-xs sm:max-w-[78%] sm:px-5 sm:py-3.5">
                <MessageContent content={msg.content} isUser />
              </div>

              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sand text-ink ring-1 ring-inset ring-border">
                <User className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
            </div>
          );
        })}

        {isGenerating && (
          <div className="flex items-start gap-2.5 sm:gap-3" role="status" aria-live="polite">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-ink-on-accent shadow-xs">
              <Bot className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <div className="inline-flex items-center gap-2.5 rounded-2xl rounded-tl-sm border border-border bg-parchment/75 px-4 py-3 text-[13px] text-ink-secondary">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" />
              Searching documents &amp; generating answer…
            </div>
          </div>
        )}

        {chatError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-terracotta-border bg-terracotta-soft px-4 py-3 text-[13px] leading-relaxed text-terracotta-text"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" aria-hidden="true" />
              <p className="break-words">{chatError}</p>
            </div>
            <button
              type="button"
              onClick={clearChatError}
              className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium underline underline-offset-2 transition-colors hover:text-ink"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Input form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="border-t border-border bg-beige/60 p-4 sm:px-6"
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={inputDisabled}
            placeholder={
              hasDocuments
                ? 'Ask a question about your documents…'
                : hasPendingDocuments
                  ? 'Process a document above to ask questions…'
                  : 'Upload & process a document above first…'
            }
            aria-label="Ask a question about your documents"
            className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-border bg-ivory px-4 py-2.5 text-sm text-ink shadow-xs transition-colors placeholder:text-ink-muted focus:border-accent-secondary focus:outline-none focus:ring-2 focus:ring-accent-ring disabled:cursor-not-allowed disabled:bg-parchment/70 disabled:opacity-65"
          />
          <button
            type="submit"
            disabled={inputDisabled || !question.trim()}
            className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-xs font-semibold text-ink-on-accent shadow-xs transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Generating…
              </>
            ) : (
              <>
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Send
              </>
            )}
          </button>
        </div>
        <p className="mt-2 px-1 text-[11px] text-ink-muted">
          Press Enter to send. Answers cite matching passages from your local documents.
        </p>
      </form>
    </section>
  );
}
