import { Bot, Menu } from 'lucide-react';
import { useEffect, useState } from 'react';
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

  useEffect(() => {
    if (!sidebarOpen && !assistantOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSidebarOpen(false);
        setAssistantOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [sidebarOpen, assistantOpen]);

  return (
    <div className="flex h-full overflow-hidden bg-parchment text-ink">
      {/* Desktop sidebar */}
      <div className="hidden lg:flex lg:shrink-0">
        <Sidebar health={health} />
      </div>

      {/* Mobile sidebar drawer */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <button
            type="button"
            className="fixed inset-0 bg-scrim/35 backdrop-blur-[1px] transition-opacity"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation overlay"
          />
          <div className="relative z-10 flex h-full shadow-lg">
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
        {/* Responsive top header */}
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-border bg-ivory/95 px-4 backdrop-blur-xs sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent text-ink-secondary transition-colors hover:border-border hover:bg-sand hover:text-ink lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="lg:hidden">
              <Logo compact />
            </div>
            <p className="hidden truncate text-[13px] font-medium text-ink-muted lg:block">
              Your documents. One intelligent assistant.
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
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
            <span className="hidden rounded-full border border-border bg-beige px-2.5 py-1 text-[11px] font-medium text-ink-secondary lg:inline-flex">
              RAG Workspace
            </span>
            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-border bg-ivory px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-sand xl:hidden"
              aria-label="Open assistant panel"
            >
              <Bot className="h-3.5 w-3.5 text-accent" />
              <span className="hidden sm:inline">Assistant</span>
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </div>

      {/* Desktop assistant panel (xl+) */}
      <div className="hidden xl:flex xl:shrink-0">
        <AssistantPanel />
      </div>

      {/* Slide-over assistant panel (<xl) */}
      {assistantOpen && (
        <div
          className="fixed inset-0 z-40 flex justify-end xl:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Assistant info panel"
        >
          <button
            type="button"
            className="fixed inset-0 bg-scrim/35 backdrop-blur-[1px] transition-opacity"
            onClick={() => setAssistantOpen(false)}
            aria-label="Close assistant overlay"
          />
          <div className="relative z-10 flex h-full w-full max-w-sm shadow-lg">
            <AssistantPanel onCloseMobile={() => setAssistantOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
