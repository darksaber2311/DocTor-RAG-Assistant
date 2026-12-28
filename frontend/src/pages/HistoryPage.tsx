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
    <div className="mx-auto max-w-4xl space-y-6">
      <section className="flex flex-wrap items-start justify-between gap-4 border-b border-border/80 pb-5">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-[28px]">
            Chat history
          </h1>
          <p className="text-sm leading-relaxed text-ink-secondary">
            Reopen or delete previous conversations and their source citations.
          </p>
        </div>
        <button
          type="button"
          onClick={handleNewChat}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-ink-on-accent shadow-xs transition-colors duration-150 hover:bg-accent-hover"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          New chat
        </button>
      </section>

      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-accent-soft/80 px-4 py-3 text-xs leading-relaxed text-accent-text">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <p>
          <span className="font-semibold">Browser-local history (IndexedDB):</span>{' '}
          Conversations and citations are stored only in this browser. They are not
          cloud-synced across devices or accounts.
        </p>
      </div>

      {historyError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-terracotta-border bg-terracotta-soft px-4 py-3.5 text-xs text-terracotta-text sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" aria-hidden="true" />
            <p className="break-words">{historyError}</p>
          </div>
          <button
            type="button"
            onClick={() => void refreshHistory()}
            className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-terracotta-border bg-ivory px-3 py-1.5 text-xs font-medium text-terracotta-text transition-colors hover:bg-sand"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {deleteError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-terracotta-border bg-terracotta-soft px-4 py-3 text-xs text-terracotta-text"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-terracotta" aria-hidden="true" />
          <p className="break-words">{deleteError}</p>
        </div>
      )}

      {isLoadingHistory ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-center gap-2.5 rounded-2xl border border-border bg-ivory px-5 py-12 text-[13px] text-ink-secondary shadow-xs"
        >
          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          Loading saved conversations…
        </div>
      ) : conversations.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-strong bg-ivory px-6 py-12 text-center shadow-xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-beige text-ink-muted ring-1 ring-inset ring-border">
            <History className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-sm font-semibold text-ink">
            No conversations yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-ink-secondary">
            Start a new conversation on the workspace page and it will be saved here
            automatically.
          </p>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Saved conversations">
          {conversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const isConfirming = confirmDeleteId === conv.id;
            const isDeleting = deletingId === conv.id;

            return (
              <li
                key={conv.id}
                className={`rounded-xl border p-4 shadow-xs transition-colors duration-150 ${
                  isActive
                    ? 'border-accent-secondary bg-accent-soft/60 ring-1 ring-inset ring-accent-ring'
                    : 'border-border bg-ivory hover:border-border-strong hover:bg-parchment/45'
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset ${
                        isActive
                          ? 'bg-ivory text-accent ring-accent-ring'
                          : 'bg-accent-soft text-accent ring-border/70'
                      }`}
                    >
                      <MessageSquare className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="break-words text-sm font-semibold leading-snug text-ink sm:truncate">
                        {conv.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs tabular-nums text-ink-muted">
                        <span>
                          {conv.messageCount}{' '}
                          {conv.messageCount === 1 ? 'message' : 'messages'}
                        </span>
                        <span aria-hidden="true">&middot;</span>
                        <span>{formatTimestamp(conv.updatedAt)}</span>
                        {isActive && (
                          <span className="rounded-md border border-border bg-ivory px-1.5 py-0.5 text-[10px] font-semibold text-accent-text">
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
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-ivory px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-150 hover:border-border-strong hover:bg-sand"
                    >
                      Open
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>

                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[34px] rounded-lg border border-border bg-ivory px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-sand hover:text-ink disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleConfirmDelete(conv.id)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-terracotta px-3 py-1.5 text-xs font-medium text-ink-on-accent transition-colors hover:bg-terracotta-hover disabled:opacity-60"
                        >
                          {isDeleting ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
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
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-border bg-ivory px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-terracotta-border hover:bg-terracotta-soft hover:text-terracotta-text disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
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
