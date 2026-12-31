'use client';

import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { Button } from '@/components/ui/button';
import { adminApi } from '@/lib/api/admin';
import { queryKeys } from '@/lib/api/query-keys';
import { formatCentsBrl } from '@/lib/billing-ui';

const MRR_TOOLTIP =
  'Soma dos planos com assinatura ativa. Escritório suspenso com assinatura ativa entra no MRR.';

function MetricCard({
  label,
  value,
  mono = false,
  tooltip,
}: {
  label: string;
  value: string;
  mono?: boolean;
  tooltip?: string;
}) {
  const tipId = useId();
  const [open, setOpen] = useState(false);

  return (
    <article className="rounded-xl border border-border bg-surface p-4">
      <div className="flex items-center gap-1">
        <p className="text-xs uppercase tracking-wide text-text3">{label}</p>
        {tooltip ? (
          <button
            type="button"
            className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-md text-text2 hover:bg-surface2 hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
            aria-expanded={open}
            aria-controls={tipId}
            aria-label={`Explicação de ${label}`}
            data-testid="mrr-tooltip-trigger"
            onClick={() => setOpen((prev) => !prev)}
            onBlur={() => setOpen(false)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setOpen(false);
              }
            }}
          >
            <span
              aria-hidden
              className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-border2 text-[11px] font-semibold"
            >
              ?
            </span>
          </button>
        ) : null}
      </div>
      <p
        className={[
          'mt-2 text-2xl font-semibold text-text',
          mono ? 'font-mono tabular-nums' : '',
        ].join(' ')}
      >
        {value}
      </p>
      {tooltip && open ? (
        <p
          id={tipId}
          role="tooltip"
          data-testid="mrr-tooltip"
          className="mt-2 rounded-md border border-border bg-surface2 px-2 py-2 text-xs leading-relaxed text-text2"
        >
          {tooltip}
        </p>
      ) : null}
    </article>
  );
}

export function AdminDashboardView() {
  const query = useQuery({
    queryKey: queryKeys.adminDashboard(),
    queryFn: ({ signal }) => adminApi.dashboard(signal),
  });

  if (query.isLoading) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold text-text">Dashboard</h1>
        <LoadingBlock label="Carregando indicadores…" />
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold text-text">Dashboard</h1>
        <AuthErrorBanner error={query.error} />
        <Button type="button" variant="secondary" onClick={() => void query.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  }

  const data = query.data;

  return (
    <div className="space-y-6" data-testid="admin-dashboard">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-text">Dashboard</h1>
        <p className="text-sm text-text2">
          Indicadores operacionais da plataforma (MRR, escritórios, XMLs, IA e
          filas).
        </p>
      </div>

      <div className="grid gap-3 tablet:grid-cols-2 desktop:grid-cols-3">
        <MetricCard
          label="MRR"
          value={formatCentsBrl(data.mrrCents)}
          mono
          tooltip={MRR_TOOLTIP}
        />
        <MetricCard
          label="Escritórios ativos"
          value={String(data.tenants.active)}
          mono
        />
        <MetricCard
          label="Períodos de teste"
          value={String(data.tenants.trial)}
          mono
        />
        <MetricCard
          label="Inadimplentes"
          value={String(data.tenants.delinquent)}
          mono
        />
        <MetricCard
          label="XMLs no mês"
          value={String(data.usage.xmlsMonth)}
          mono
        />
        <MetricCard
          label="Créditos de IA no mês"
          value={String(data.usage.aiCreditsMonth)}
          mono
        />
      </div>

      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <h2 className="text-lg font-semibold text-text">Saúde das filas</h2>
        {data.queues.length === 0 ? (
          <EmptyBlock
            title="Nenhuma fila reportada."
            description="A saúde das filas aparece aqui quando houver dados do processamento."
          />
        ) : (
          <ul className="grid gap-2 tablet:grid-cols-2">
            {data.queues.map((queue) => (
              <li
                key={queue.name}
                className="rounded-md border border-border bg-surface2 px-3 py-3 text-sm"
              >
                <p className="font-medium text-text">{queue.name}</p>
                <p className="mt-1 font-mono text-xs tabular-nums text-text2">
                  waiting {queue.waiting} · active {queue.active} · failed{' '}
                  {queue.failed}
                  {queue.delayed != null ? ` · delayed ${queue.delayed}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
