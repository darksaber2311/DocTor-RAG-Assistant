import logoSvg from '../assets/doctor-logo.svg';

interface LogoProps {
  compact?: boolean;
}

export function Logo({ compact = false }: LogoProps) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 select-none">
      <img
        src={logoSvg}
        alt="DocTor logo"
        className="h-8 w-8 shrink-0 rounded-lg shadow-xs"
      />
      <div className="min-w-0 leading-tight">
        <span className="block truncate text-[15px] font-semibold tracking-tight text-ink">
          DocTor
        </span>
        {!compact && (
          <span className="block truncate text-[11px] font-medium text-ink-muted">
            Enterprise Knowledge
          </span>
        )}
      </div>
    </div>
  );
}
