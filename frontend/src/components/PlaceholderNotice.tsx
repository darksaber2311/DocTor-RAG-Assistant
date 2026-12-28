import type { LucideIcon } from 'lucide-react';

interface PlaceholderNoticeProps {
  icon: LucideIcon;
  title: string;
  description: string;
  badgeText?: string;
}

export function PlaceholderNotice({
  icon: Icon,
  title,
  description,
  badgeText = 'Planned for a later phase',
}: PlaceholderNoticeProps) {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <section className="space-y-1.5 border-b border-border/80 pb-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-[28px]">
            {title}
          </h1>
          <span className="inline-flex items-center rounded-full border border-border bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent-text">
            {badgeText}
          </span>
        </div>
        <p className="max-w-2xl text-sm leading-relaxed text-ink-secondary">
          {description}
        </p>
      </section>

      <div className="rounded-2xl border border-dashed border-border-strong bg-ivory p-6 shadow-xs sm:p-8">
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent ring-1 ring-inset ring-border">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <h2 className="text-sm font-semibold text-ink">
              No configurable settings yet
            </h2>
            <p className="text-[13px] leading-relaxed text-ink-secondary">
              This section is reserved for upcoming workspace controls. Current
              runtime configuration is managed through environment variables.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
