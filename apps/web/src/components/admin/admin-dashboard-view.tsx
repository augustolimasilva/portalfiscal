'use client';

import { useQuery } from '@tanstack/react-query';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { Button } from '@/components/ui/button';
import { adminApi } from '@/lib/api/admin';
import { queryKeys } from '@/lib/api/query-keys';
import { formatCentsBrl } from '@/lib/billing-ui';

function MetricCard({
  label,
  value,
  mono = false,
  hint,
}: {
  label: string;
  value: string;
  mono?: boolean;
  hint?: string;
}) {
  return (
    <article className="rounded-xl border border-border bg-surface p-4">
      <p className="text-xs uppercase tracking-wide text-text3">{label}</p>
      <p
        className={[
          'mt-2 text-2xl font-semibold text-text',
          mono ? 'font-mono tabular-nums' : '',
        ].join(' ')}
      >
        {value}
      </p>
      {hint ? <p className="mt-2 text-xs leading-relaxed text-text3">{hint}</p> : null}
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
          hint="Soma dos planos com assinatura ativa. Escritório suspenso com assinatura ativa entra no MRR."
        />
        <MetricCard
          label="Escritórios ativos"
          value={String(data.tenants.active)}
          mono
        />
        <MetricCard label="Trials" value={String(data.tenants.trial)} mono />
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
            description="A saúde das filas BullMQ aparece aqui quando o backend da #70 estiver disponível."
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
