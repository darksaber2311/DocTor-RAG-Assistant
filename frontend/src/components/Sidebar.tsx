import {
  FileText,
  History,
  PlusSquare,
  Settings,
  X,
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useConversations } from '../context/ConversationContext';
import { useWorkspace } from '../context/WorkspaceContext';
import type { ConnectionState } from '../types/api';
import { ConnectionStatus } from './ConnectionStatus';
import { Logo } from './Logo';

interface SidebarProps {
  health: {
    state: ConnectionState;
    statusMessage: string;
    latencyMs: number | null;
    lastCheckedAt: Date | null;
    retry: () => void;
  };
  onNavigate?: () => void;
  onCloseMobile?: () => void;
}

const PRIMARY_NAV_ITEMS = [
  { to: '/', label: 'New workspace', icon: PlusSquare, end: true },
  { to: '/documents', label: 'Documents', icon: FileText, end: false },
  { to: '/history', label: 'Chat history', icon: History, end: false },
];

const SYSTEM_NAV_ITEMS = [
  { to: '/settings', label: 'Settings', icon: Settings, end: false },
];

export function Sidebar({ health, onNavigate, onCloseMobile }: SidebarProps) {
  const { metadata } = useWorkspace();
  const { conversations } = useConversations();
  const docCount = metadata?.documentCount ?? 0;
  const convCount = conversations.length;

  const renderNavItem = ({
    to,
    label,
    icon: Icon,
    end,
  }: (typeof PRIMARY_NAV_ITEMS)[number]) => (
    <NavLink
      key={to}
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        `group flex min-h-[38px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-[13px] transition-colors duration-150 ${
          isActive
            ? 'bg-ivory font-semibold text-accent-text shadow-xs ring-1 ring-inset ring-border'
            : 'font-medium text-ink-secondary hover:bg-sand hover:text-ink'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span className="flex min-w-0 items-center gap-2.5">
            <Icon
              className={`h-4 w-4 shrink-0 transition-colors ${
                isActive ? 'text-accent' : 'text-ink-muted group-hover:text-ink-secondary'
              }`}
              aria-hidden="true"
            />
            <span className="truncate">{label}</span>
          </span>
          {to === '/documents' && docCount > 0 && (
            <span className="shrink-0 rounded-md bg-parchment px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-accent-text ring-1 ring-inset ring-border">
              {docCount}
            </span>
          )}
          {to === '/history' && convCount > 0 && (
            <span className="shrink-0 rounded-md bg-parchment px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-accent-text ring-1 ring-inset ring-border">
              {convCount}
            </span>
          )}
          {to === '/settings' && (
            <span className="shrink-0 rounded-md border border-border bg-parchment px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
              Soon
            </span>
          )}
        </>
      )}
    </NavLink>
  );

  return (
    <aside className="flex h-full w-64 flex-col border-r border-border bg-beige">
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-border px-4">
        <Logo />
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-sand hover:text-ink lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-5" aria-label="Primary navigation">
        <div className="space-y-1">
          <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
            Workspace
          </p>
          {PRIMARY_NAV_ITEMS.map(renderNavItem)}
        </div>

        <div className="mt-6 space-y-1 border-t border-border/80 pt-5">
          <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
            System
          </p>
          {SYSTEM_NAV_ITEMS.map(renderNavItem)}
        </div>
      </nav>

      <div className="shrink-0 border-t border-border p-3.5">
        <ConnectionStatus
          state={health.state}
          statusMessage={health.statusMessage}
          latencyMs={health.latencyMs}
          lastCheckedAt={health.lastCheckedAt}
          onRetry={health.retry}
        />
        <p className="mt-2.5 px-1 text-[10px] font-medium tracking-wide text-ink-muted">
          DocTor &middot; Grounded RAG
        </p>
      </div>
    </aside>
  );
}
