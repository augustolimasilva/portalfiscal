import type { Semaphore } from '@saas-fiscal/shared';

import { semaphoreLabel } from '@/lib/pareto-ui';

const styles: Record<Semaphore, string> = {
  RED: 'border-[color:var(--red)] bg-[color:var(--red-soft)] text-[color:var(--red)]',
  AMBER:
    'border-[color:var(--amber)] bg-[color:var(--amber-soft)] text-amber',
  GREEN:
    'border-[color:var(--emerald)] bg-[color:var(--emerald-soft)] text-emerald',
};

type SemaphoreBadgeProps = {
  semaphore: Semaphore;
  className?: string;
};

export function SemaphoreBadge({
  semaphore,
  className = '',
}: SemaphoreBadgeProps) {
  return (
    <span
      className={[
        'inline-flex min-h-touch items-center rounded-md border px-2.5 text-xs font-semibold tracking-wide',
        styles[semaphore],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      title={semaphoreLabel(semaphore)}
    >
      {semaphoreLabel(semaphore)}
    </span>
  );
}
