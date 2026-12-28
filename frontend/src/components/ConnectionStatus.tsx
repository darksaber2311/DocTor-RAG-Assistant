import { RefreshCw } from 'lucide-react';
import type { ConnectionState } from '../types/api';

interface ConnectionStatusProps {
  state: ConnectionState;
  statusMessage: string;
  latencyMs: number | null;
  lastCheckedAt: Date | null;
  onRetry: () => void;
  compact?: boolean;
}

const STATE_CONFIG: Record<
  ConnectionState,
  {
    label: string;
    dotClass: string;
    badgeClass: string;
  }
> = {
  connecting: {
    label: 'Connecting',
    dotClass: 'bg-ochre animate-pulse',
    badgeClass: 'bg-ochre-soft text-ochre-text border-ochre-border',
  },
  connected: {
    label: 'Connected',
    dotClass: 'bg-sage',
    badgeClass: 'bg-sage-soft text-sage-text border-sage-border',
  },
  disconnected: {
    label: 'Disconnected',
    dotClass: 'bg-terracotta',
    badgeClass: 'bg-terracotta-soft text-terracotta-text border-terracotta-border',
  },
};

export function ConnectionStatus({
  state,
  statusMessage,
  latencyMs,
  lastCheckedAt,
  onRetry,
  compact = false,
}: ConnectionStatusProps) {
  const cfg = STATE_CONFIG[state];

  if (compact) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${cfg.badgeClass}`}
        title={statusMessage}
        aria-label={`API status: ${cfg.label}`}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${cfg.dotClass}`} aria-hidden="true" />
        {cfg.label}
      </span>
    );
  }

  return (
    <div
      className="rounded-xl border border-border bg-ivory p-3 shadow-xs"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${cfg.dotClass}`} aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-ink">
            API: {cfg.label}
          </span>
        </div>
        <button
          type="button"
          onClick={onRetry}
          disabled={state === 'connecting'}
          className="inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-md border border-border bg-parchment px-2 py-1 text-[11px] font-medium text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:bg-sand hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
          aria-label="Retry backend connection"
        >
          <RefreshCw
            className={`h-3 w-3 ${state === 'connecting' ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Retry
        </button>
      </div>

      <p className="mt-1.5 text-[11px] leading-relaxed text-ink-secondary">
        {statusMessage}
      </p>

      {(latencyMs !== null || lastCheckedAt !== null) && (
        <div className="mt-2 flex items-center justify-between border-t border-border/80 pt-2 text-[10px] font-medium tabular-nums text-ink-muted">
          <span>
            {latencyMs !== null ? `${latencyMs} ms` : 'Awaiting response'}
          </span>
          {lastCheckedAt && (
            <span>
              {lastCheckedAt.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
