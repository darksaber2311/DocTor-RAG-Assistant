import { ArrowRight, Bot, FileText, History, ShieldCheck, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useConversations } from '../context/ConversationContext';
import { useWorkspace } from '../context/WorkspaceContext';

interface AssistantPanelProps {
  onCloseMobile?: () => void;
}

export function AssistantPanel({ onCloseMobile }: AssistantPanelProps) {
  const { metadata } = useWorkspace();
  const { conversations, activeMessages } = useConversations();

  const docCount = metadata?.documentCount ?? 0;
  const chunkCount = metadata?.totalChunkCount ?? 0;

  return (
    <aside
      className="flex h-full w-full flex-col border-l border-border bg-ivory lg:w-[320px] xl:w-[340px]"
      aria-label="Assistant info panel"
    >
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-border px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent ring-1 ring-inset ring-border">
            <Bot className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold tracking-tight text-ink">
              DocTor Assistant
            </h2>
            <p className="truncate text-[11px] text-ink-muted">
              Grounded RAG workspace
            </p>
          </div>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-sand hover:text-ink xl:hidden"
            aria-label="Close assistant panel"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
        <section aria-label="Workspace status">
          <h3 className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
            Workspace status
          </h3>
          <div className="rounded-xl border border-border bg-parchment/75 px-4 py-1">
            <dl className="divide-y divide-border/75 text-[13px]">
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-ink-secondary">Saved documents</dt>
                <dd className="font-semibold tabular-nums text-ink">{docCount}</dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-ink-secondary">Indexed chunks</dt>
                <dd className="font-semibold tabular-nums text-ink">{chunkCount}</dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-ink-secondary">Saved conversations</dt>
                <dd className="font-semibold tabular-nums text-ink">{conversations.length}</dd>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <dt className="text-ink-secondary">Active chat messages</dt>
                <dd className="font-semibold tabular-nums text-ink">{activeMessages.length}</dd>
              </div>
            </dl>
          </div>
        </section>

        <div className="rounded-xl border border-border bg-accent-soft/80 p-4 text-xs leading-relaxed text-accent-text">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <p>
              Answers are grounded in retrieved ChromaDB passages only. Click any
              <span className="font-semibold"> Source</span> pill under an answer to
              inspect the exact supporting excerpt.
            </p>
          </div>
        </div>

        <section aria-label="Quick navigation" className="space-y-2">
          <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
            Quick links
          </h3>
          <Link
            to="/documents"
            onClick={onCloseMobile}
            className="group flex min-h-[42px] items-center justify-between gap-2 rounded-xl border border-border bg-ivory px-3.5 py-2.5 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-border-strong hover:bg-sand"
          >
            <span className="flex items-center gap-2.5">
              <FileText className="h-4 w-4 text-accent" aria-hidden="true" />
              Manage documents
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-ink-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden="true" />
          </Link>
          <Link
            to="/history"
            onClick={onCloseMobile}
            className="group flex min-h-[42px] items-center justify-between gap-2 rounded-xl border border-border bg-ivory px-3.5 py-2.5 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-border-strong hover:bg-sand"
          >
            <span className="flex items-center gap-2.5">
              <History className="h-4 w-4 text-accent" aria-hidden="true" />
              Browse chat history
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-ink-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden="true" />
          </Link>
        </section>
      </div>

      <div className="shrink-0 border-t border-border bg-beige/60 px-5 py-3.5">
        <p className="text-center text-[11px] leading-relaxed text-ink-muted">
          Documents &amp; chat history stay locally in this browser (IndexedDB).
        </p>
      </div>
    </aside>
  );
}
