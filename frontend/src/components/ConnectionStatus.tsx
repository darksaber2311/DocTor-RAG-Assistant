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
    dotClass: 'bg-amber-500 animate-pulse',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  connected: {
    label: 'Connected',
    dotClass: 'bg-emerald-500',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  disconnected: {
    label: 'Disconnected',
    dotClass: 'bg-rose-500',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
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
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${cfg.badgeClass}`}
        title={statusMessage}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${cfg.dotClass}`} />
        {cfg.label}
      </span>
    );
  }

  return (
    <div
      className="rounded-xl border border-slate-200 bg-slate-50/80 p-3"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`h-2 w-2 shrink-0 rounded-full ${cfg.dotClass}`} />
          <span className="text-xs font-semibold text-slate-800">
            API: {cfg.label}
          </span>
        </div>
        <button
          type="button"
          onClick={onRetry}
          disabled={state === 'connecting'}
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
          aria-label="Retry backend connection"
        >
          <RefreshCw
            className={`h-3 w-3 ${state === 'connecting' ? 'animate-spin' : ''}`}
          />
          Retry
        </button>
      </div>

      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
        {statusMessage}
      </p>

      {(latencyMs !== null || lastCheckedAt !== null) && (
        <div className="mt-2 flex items-center justify-between border-t border-slate-200/80 pt-1.5 text-[10px] font-medium text-slate-400">
          <span>
            {latencyMs !== null ? `Latency: ${latencyMs} ms` : 'Awaiting response'}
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
