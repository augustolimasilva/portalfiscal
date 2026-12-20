import type { ReactNode } from 'react';

type KpiCardProps = {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'default' | 'red' | 'amber' | 'emerald' | 'indigo';
};

const toneBorder: Record<NonNullable<KpiCardProps['tone']>, string> = {
  default: 'border-border',
  red: 'border-[color:var(--red)]/40',
  amber: 'border-[color:var(--amber)]/40',
  emerald: 'border-[color:var(--emerald)]/40',
  indigo: 'border-[color:var(--indigo)]/40',
};

export function KpiCard({
  label,
  value,
  hint,
  tone = 'default',
}: KpiCardProps) {
  return (
    <div
      className={[
        'min-w-0 rounded-lg border bg-surface2 px-4 py-3',
        toneBorder[tone],
      ].join(' ')}
    >
      <p className="text-xs uppercase tracking-wide text-text3">{label}</p>
      <p className="mt-1 break-words font-mono text-xl tabular-nums text-text">
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-text3">{hint}</p> : null}
    </div>
  );
}
