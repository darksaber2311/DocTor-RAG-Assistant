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
    <div className="mx-auto max-w-2xl py-8">
      <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-xs">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <Icon className="h-5 w-5" />
        </div>
        <span className="mt-4 inline-flex items-center rounded-full border border-indigo-100 bg-indigo-50/70 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700">
          {badgeText}
        </span>
        <h1 className="mt-3 text-xl font-semibold tracking-tight text-slate-900">
          {title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-500">
          {description}
        </p>
      </div>
    </div>
  );
}
