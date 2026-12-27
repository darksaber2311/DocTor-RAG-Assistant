import {
  AlertCircle,
  ArrowRight,
  History,
  Info,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useConversations } from '../context/ConversationContext';

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function HistoryPage() {
  const navigate = useNavigate();
  const {
    conversations,
    activeConversationId,
    isLoadingHistory,
    historyError,
    refreshHistory,
    openConversation,
    startNewConversation,
    removeConversation,
  } = useConversations();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleOpen = async (conversationId: string) => {
    await openConversation(conversationId);
    navigate('/');
  };

  const handleNewChat = () => {
    startNewConversation();
    navigate('/');
  };

  const handleConfirmDelete = async (conversationId: string) => {
    setDeletingId(conversationId);
    setDeleteError(null);
    try {
      await removeConversation(conversationId);
      setConfirmDeleteId(null);
    } catch (error) {
      setDeleteError(
        error instanceof Error && error.message.trim()
          ? error.message
          : 'Unable to delete conversation from browser storage.',
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Chat history
          </h1>
          <p className="text-sm leading-relaxed text-slate-600">
            Reopen or delete previous conversations and their source citations.
          </p>
        </div>
        <button
          type="button"
          onClick={handleNewChat}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-700"
        >
          <Plus className="h-3.5 w-3.5" />
          New chat
        </button>
      </section>

      <div className="flex items-start gap-2.5 rounded-xl border border-indigo-100 bg-indigo-50/70 px-4 py-3 text-xs leading-relaxed text-indigo-800">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
        <p>
          <span className="font-semibold">Browser-local history (IndexedDB):</span>{' '}
          Conversations and citations are stored only in this browser. They are not
          cloud-synced across devices or accounts.
        </p>
      </div>

      {historyError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-xs text-rose-700 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{historyError}</p>
          </div>
          <button
            type="button"
            onClick={() => void refreshHistory()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {deleteError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{deleteError}</p>
        </div>
      )}

      {isLoadingHistory ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-10 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
          Loading saved conversations…
        </div>
      ) : conversations.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
            <History className="h-5 w-5" />
          </div>
          <h2 className="mt-3 text-sm font-semibold text-slate-900">
            No conversations yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
            Start a new conversation on the workspace page and it will be saved here
            automatically.
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5" aria-label="Saved conversations">
          {conversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const isConfirming = confirmDeleteId === conv.id;
            const isDeleting = deletingId === conv.id;

            return (
              <li
                key={conv.id}
                className={`rounded-xl border bg-white p-4 transition-colors ${
                  isActive
                    ? 'border-indigo-200 bg-indigo-50/30'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                      <MessageSquare className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {conv.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span>
                          {conv.messageCount}{' '}
                          {conv.messageCount === 1 ? 'message' : 'messages'}
                        </span>
                        <span>{formatTimestamp(conv.updatedAt)}</span>
                        {isActive && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                            Active
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpen(conv.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Open
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>

                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleConfirmDelete(conv.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-60"
                        >
                          {isDeleting ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              Deleting…
                            </>
                          ) : (
                            'Confirm delete'
                          )}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => {
                          setDeleteError(null);
                          setConfirmDeleteId(conv.id);
                        }}
                        aria-label={`Delete conversation ${conv.title}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
