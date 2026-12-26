import logoSvg from '../assets/doctor-logo.svg';

interface LogoProps {
  compact?: boolean;
}

export function Logo({ compact = false }: LogoProps) {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <img src={logoSvg} alt="DocTor logo" className="h-8 w-8 shrink-0" />
      <div className="min-w-0 leading-tight">
        <span className="block text-[15px] font-semibold tracking-tight text-slate-900">
          DocTor
        </span>
        {!compact && (
          <span className="block truncate text-[11px] font-medium text-slate-500">
            Enterprise Knowledge
          </span>
        )}
      </div>
    </div>
  );
}
