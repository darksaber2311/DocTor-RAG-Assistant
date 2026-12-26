import { Bot, Lock, Send, X } from 'lucide-react';

interface AssistantPanelProps {
  onCloseMobile?: () => void;
}

export function AssistantPanel({ onCloseMobile }: AssistantPanelProps) {
  return (
    <aside
      className="flex h-full w-full flex-col border-l border-slate-200 bg-white lg:w-[340px] xl:w-[380px]"
      aria-label="Assistant panel"
    >
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-100 px-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">DocTor Assistant</h2>
            <p className="text-[11px] text-slate-500">Document Q&amp;A preview</p>
          </div>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 xl:hidden"
            aria-label="Close assistant panel"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
              <Bot className="h-3.5 w-3.5" />
            </div>
            <div className="space-y-2 text-xs leading-relaxed text-slate-600">
              <p className="font-semibold text-slate-900">
                Hello, I&apos;m DocTor.
              </p>
              <p>
                Once document ingestion and retrieval workflows are connected in upcoming
                phases, you will be able to ask questions across your uploaded knowledge
                base and receive grounded, citation-backed answers right here.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-dashed border-slate-200 px-4 py-3 text-center">
          <div className="mx-auto flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <Lock className="h-3.5 w-3.5" />
          </div>
          <p className="mt-2 text-xs font-medium text-slate-700">
            Document Q&amp;A is not enabled yet
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
            Interactive chat, embedding search, and AI answer generation will be
            enabled in a later phase.
          </p>
        </div>
      </div>

      <div className="shrink-0 border-t border-slate-100 bg-slate-50/50 p-4">
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-100/80 px-3 py-2.5">
          <input
            type="text"
            disabled
            placeholder="Ask a question once documents are enabled…"
            className="w-full cursor-not-allowed bg-transparent text-xs text-slate-500 placeholder:text-slate-400 focus:outline-none"
            aria-label="Chat input disabled"
          />
          <button
            type="button"
            disabled
            className="inline-flex h-7 w-7 shrink-0 cursor-not-allowed items-center justify-center rounded-lg bg-slate-300 text-white"
            aria-label="Send message (disabled)"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </div>
        <p className="mt-2 text-center text-[10px] text-slate-400">
          Chat input is disabled during Phase 1 foundation setup.
        </p>
      </div>
    </aside>
  );
}
