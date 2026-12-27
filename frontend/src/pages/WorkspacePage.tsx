import { ChevronDown, ChevronUp, Database, SearchCheck, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { ChatWorkspace } from '../components/ChatWorkspace';
import { EmptyDocumentsState } from '../components/EmptyDocumentsState';
import { RetrievalTester } from '../components/RetrievalTester';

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
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="space-y-2">
        <div className="inline-flex items-center rounded-full border border-indigo-100 bg-indigo-50/70 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700">
          Enterprise RAG Knowledge Assistant
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
          Welcome to DocTor
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-slate-600">
          Your documents. One intelligent assistant. Ask questions across your
          uploaded knowledge base and inspect grounded, citation-backed answers.
        </p>
      </section>

      <EmptyDocumentsState />

      <ChatWorkspace />

      {/* Keep Phase 4 raw retrieval tester accessible as a collapsible inspection tool */}
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setShowRetrievalInspector((prev) => !prev)}
          aria-expanded={showRetrievalInspector}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
        >
          <SearchCheck className="h-3.5 w-3.5 text-indigo-600" />
          Retrieval inspector (debug)
          {showRetrievalInspector ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>

        {showRetrievalInspector && <RetrievalTester />}
      </div>

      <section aria-label="Architecture overview">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Architecture overview
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {ARCHITECTURE_PILLARS.map(({ icon: Icon, title, description }) => (
            <div
              key={title}
              className="rounded-xl border border-slate-200 bg-white p-4"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-indigo-600">
                <Icon className="h-4 w-4" />
              </div>
              <h3 className="mt-3 text-xs font-semibold text-slate-900">{title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                {description}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
