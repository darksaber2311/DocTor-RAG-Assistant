import { ChevronDown, ChevronUp, Database, SearchCheck, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { ChatWorkspace } from '../components/ChatWorkspace';
import { RetrievalTester } from '../components/RetrievalTester';
import { WorkspaceDocumentPanel } from '../components/WorkspaceDocumentPanel';

const ARCHITECTURE_PILLARS = [
  {
    icon: Database,
    title: 'Client-side knowledge store',
    description:
      'Documents, compact embeddings, and chat history are stored locally in your browser via IndexedDB.',
  },
  {
    icon: SearchCheck,
    title: 'Semantic vector retrieval',
    description:
      'FastAPI and in-memory ChromaDB retrieve the most relevant passages for every question.',
  },
  {
    icon: Sparkles,
    title: 'Grounded assistant answers',
    description:
      'Gemini generates answers strictly from retrieved passages with verifiable source citations.',
  },
];

export function WorkspacePage() {
  const [showRetrievalInspector, setShowRetrievalInspector] = useState(false);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <section className="space-y-2">
        <div className="inline-flex items-center rounded-full border border-border bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent-text">
          Enterprise RAG Knowledge Assistant
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-[30px] sm:leading-tight">
          Welcome to DocTor
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-ink-secondary">
          Your documents. One intelligent assistant. Ask questions across your
          uploaded knowledge base and inspect grounded, citation-backed answers.
        </p>
      </section>

      <WorkspaceDocumentPanel />

      <ChatWorkspace />

      {/* Keep Phase 4 raw retrieval tester accessible as a collapsible inspection tool */}
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setShowRetrievalInspector((prev) => !prev)}
          aria-expanded={showRetrievalInspector}
          className="inline-flex min-h-[36px] items-center gap-2 rounded-lg border border-border bg-ivory px-3.5 py-1.5 text-xs font-medium text-ink-secondary shadow-xs transition-colors duration-150 hover:border-border-strong hover:bg-sand hover:text-ink"
        >
          <SearchCheck className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          Retrieval inspector (debug)
          {showRetrievalInspector ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>

        {showRetrievalInspector && <RetrievalTester />}
      </div>

      <section aria-label="Architecture overview" className="pt-1">
        <h2 className="mb-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
          Architecture overview
        </h2>
        <div className="grid gap-3.5 sm:grid-cols-3">
          {ARCHITECTURE_PILLARS.map(({ icon: Icon, title, description }) => (
            <div
              key={title}
              className="rounded-xl border border-border bg-ivory p-5 shadow-xs transition-colors duration-150 hover:border-border-strong"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-beige text-accent ring-1 ring-inset ring-border/70">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </div>
              <h3 className="mt-3.5 text-[13px] font-semibold text-ink">{title}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                {description}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
