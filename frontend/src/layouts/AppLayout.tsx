import { Bot, Menu } from 'lucide-react';
import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { AssistantPanel } from '../components/AssistantPanel';
import { ConnectionStatus } from '../components/ConnectionStatus';
import { Logo } from '../components/Logo';
import { Sidebar } from '../components/Sidebar';
import { useBackendHealth } from '../hooks/useBackendHealth';

export function AppLayout() {
  const health = useBackendHealth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);

  return (
    <div className="flex h-full overflow-hidden bg-slate-50 text-slate-900">
      {/* Desktop sidebar */}
      <div className="hidden lg:flex lg:shrink-0">
        <Sidebar health={health} />
      </div>

      {/* Mobile sidebar drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <button
            type="button"
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation overlay"
          />
          <div className="relative z-10 flex h-full">
            <Sidebar
              health={health}
              onNavigate={() => setSidebarOpen(false)}
              onCloseMobile={() => setSidebarOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Main center column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Responsive top header for tablet/mobile */}
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 lg:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="lg:hidden">
              <Logo compact />
            </div>
            <p className="hidden truncate text-xs font-medium text-slate-500 lg:block">
              Your documents. One intelligent assistant.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="lg:hidden">
              <ConnectionStatus
                compact
                state={health.state}
                statusMessage={health.statusMessage}
                latencyMs={health.latencyMs}
                lastCheckedAt={health.lastCheckedAt}
                onRetry={health.retry}
              />
            </div>
            <span className="hidden rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 lg:inline-flex">
              Phase 5 &middot; RAG Assistant
            </span>
            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 xl:hidden"
              aria-label="Open assistant panel"
            >
              <Bot className="h-3.5 w-3.5 text-indigo-600" />
              <span className="hidden sm:inline">Assistant</span>
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>

      {/* Desktop assistant panel (xl+) */}
      <div className="hidden xl:flex xl:shrink-0">
        <AssistantPanel />
      </div>

      {/* Slide-over assistant panel (<xl) */}
      {assistantOpen && (
        <div className="fixed inset-0 z-40 flex justify-end xl:hidden">
          <button
            type="button"
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={() => setAssistantOpen(false)}
            aria-label="Close assistant overlay"
          />
          <div className="relative z-10 flex h-full w-full max-w-sm">
            <AssistantPanel onCloseMobile={() => setAssistantOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
