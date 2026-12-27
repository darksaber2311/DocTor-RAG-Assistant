import { Bot, FileText, History, ShieldCheck, X } from 'lucide-react';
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
      className="flex h-full w-full flex-col border-l border-slate-200 bg-white lg:w-[320px] xl:w-[340px]"
      aria-label="Assistant info panel"
    >
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-100 px-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">DocTor Assistant</h2>
            <p className="text-[11px] text-slate-500">Grounded RAG workspace</p>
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
          <p className="text-xs font-semibold text-slate-900">Workspace status</p>
          <dl className="mt-2.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <dt className="text-slate-500">Saved documents</dt>
              <dd className="font-semibold text-slate-900">{docCount}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-500">Indexed chunks</dt>
              <dd className="font-semibold text-slate-900">{chunkCount}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-500">Saved conversations</dt>
              <dd className="font-semibold text-slate-900">{conversations.length}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-500">Messages in active chat</dt>
              <dd className="font-semibold text-slate-900">{activeMessages.length}</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-xs leading-relaxed text-indigo-800">
          <div className="flex items-start gap-2">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
            <p>
              Answers are grounded in retrieved ChromaDB passages only. Click any
              <span className="font-semibold"> Source</span> pill under an answer to
              inspect the exact supporting excerpt.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Link
            to="/documents"
            onClick={onCloseMobile}
            className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileText className="h-4 w-4 text-indigo-600" />
            Manage documents
          </Link>
          <Link
            to="/history"
            onClick={onCloseMobile}
            className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <History className="h-4 w-4 text-indigo-600" />
            Browse chat history
          </Link>
        </div>
      </div>

      <div className="shrink-0 border-t border-slate-100 bg-slate-50/50 px-5 py-3.5">
        <p className="text-center text-[10px] text-slate-400">
          Documents &amp; chat history stay locally in this browser (IndexedDB).
        </p>
      </div>
    </aside>
  );
}
