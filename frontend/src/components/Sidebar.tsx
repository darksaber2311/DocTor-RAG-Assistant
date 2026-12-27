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

const NAV_ITEMS = [
  { to: '/', label: 'New workspace', icon: PlusSquare, end: true },
  { to: '/documents', label: 'Documents', icon: FileText, end: false },
  { to: '/history', label: 'Chat history', icon: History, end: false },
  { to: '/settings', label: 'Settings', icon: Settings, end: false },
];

export function Sidebar({ health, onNavigate, onCloseMobile }: SidebarProps) {
  const { metadata } = useWorkspace();
  const { conversations } = useConversations();
  const docCount = metadata?.documentCount ?? 0;
  const convCount = conversations.length;

  return (
    <aside className="flex h-full w-64 flex-col border-r border-slate-200 bg-white">
      <div className="flex h-16 items-center justify-between border-b border-slate-100 px-4">
        <Logo />
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
        <p className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Workspace
        </p>
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex items-center justify-between rounded-lg px-2.5 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 ${isActive ? 'text-indigo-600' : 'text-slate-400'}`}
                  />
                  {label}
                </span>
                {to === '/documents' && docCount > 0 && (
                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                    {docCount}
                  </span>
                )}
                {to === '/history' && convCount > 0 && (
                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                    {convCount}
                  </span>
                )}
                {to !== '/' && to !== '/documents' && to !== '/history' && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                    Soon
                  </span>
                )}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="border-t border-slate-100 p-3">
        <ConnectionStatus
          state={health.state}
          statusMessage={health.statusMessage}
          latencyMs={health.latencyMs}
          lastCheckedAt={health.lastCheckedAt}
          onRetry={health.retry}
        />
        <p className="mt-2.5 px-1 text-[10px] font-medium text-slate-400">
          Phase 5 &middot; RAG Assistant
        </p>
      </div>
    </aside>
  );
}
