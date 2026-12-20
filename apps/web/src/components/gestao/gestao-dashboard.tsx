'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { AssignmentsModal } from '@/components/gestao/assignments-modal';
import { CompetenceSelector } from '@/components/fiscal/competence-selector';
import { CrcDisclaimerBlock } from '@/components/fiscal/crc-disclaimer-block';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { KpiCard } from '@/components/fiscal/kpi-card';
import { ReadOnlyNotice } from '@/components/fiscal/read-only-notice';
import { SemaphoreBadge } from '@/components/fiscal/semaphore-badge';
import { Button } from '@/components/ui/button';
import { clientsApi } from '@/lib/api/clients';
import { queryKeys } from '@/lib/api/query-keys';
import { paretoApi } from '@/lib/api/pareto';
import { tenantsApi } from '@/lib/api/tenants';
import type { AuthMeResponse } from '@/lib/api/types';
import {
  currentCompetence,
  formatBrl,
  formatCnpj,
  formatPercent,
} from '@/lib/format';
import { isReadOnlySession } from '@/lib/impersonation';
import { countSemaphores } from '@/lib/pareto-ui';

type GestaoDashboardProps = {
  me: AuthMeResponse;
};

export function GestaoDashboard({ me }: GestaoDashboardProps) {
  const tenantId = me.tenant.id;
  const readOnly = isReadOnlySession(me);
  const [competence, setCompetence] = useState(currentCompetence);
  const [assignmentsOpen, setAssignmentsOpen] = useState(false);
  const [openQueue, setOpenQueue] = useState(me.tenant.openQueueEnabled);

  const overviewQuery = useQuery({
    queryKey: queryKeys.tenantsOverview(tenantId),
    queryFn: ({ signal }) => tenantsApi.overview(signal),
  });

  const summaryQuery = useQuery({
    queryKey: queryKeys.paretoSummary(tenantId, competence),
    queryFn: ({ signal }) =>
      paretoApi.summary({ competence, signal }),
  });

  const usersQuery = useQuery({
    queryKey: queryKeys.tenantsUsers(tenantId),
    queryFn: ({ signal }) => tenantsApi.listUsers(signal),
  });

  const clientsQuery = useQuery({
    queryKey: queryKeys.clients(tenantId, 1, 100),
    queryFn: ({ signal }) =>
      clientsApi.list({ page: 1, pageSize: 100, signal }),
  });

  const queueMutation = useMutation({
    mutationFn: (enabled: boolean) =>
      tenantsApi.updateSettings({ openQueueEnabled: enabled }),
    onSuccess: (result) => {
      setOpenQueue(result.openQueueEnabled);
    },
  });

  const semaphoreCounts = useMemo(
    () => countSemaphores(summaryQuery.data?.top80PercentClients ?? []),
    [summaryQuery.data?.top80PercentClients],
  );

  const analysts = (usersQuery.data?.data ?? []).filter(
    (user) => user.role === 'FISCAL_ANALYST',
  );

  const loading =
    overviewQuery.isLoading || summaryQuery.isLoading || usersQuery.isLoading;
  const error =
    overviewQuery.error ??
    summaryQuery.error ??
    usersQuery.error ??
    clientsQuery.error;

  const emptyPortfolio =
    summaryQuery.isSuccess &&
    summaryQuery.data.totalInvoicesAudited === 0 &&
    summaryQuery.data.top80PercentClients.length === 0;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <header className="flex flex-col gap-3 laptop:flex-row laptop:items-end laptop:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-text">Visão gerencial</h1>
          <p className="mt-1 text-sm text-text2">
            KPIs da carteira do dono · {me.tenant.name}
          </p>
        </div>
        <CompetenceSelector value={competence} onChange={setCompetence} />
      </header>

      <ReadOnlyNotice visible={readOnly} />
      <AuthErrorBanner error={error} />
      <AuthErrorBanner error={queueMutation.error} />

      {loading ? <LoadingBlock label="Carregando indicadores…" /> : null}

      {!loading && !error ? (
        <>
          <section
            aria-label="Indicadores principais"
            className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-4"
          >
            <KpiCard
              label="R$ em risco"
              value={formatBrl(summaryQuery.data?.totalRiskBrl)}
              tone="red"
              hint={`Competência ${competence}`}
            />
            <KpiCard
              label="CNPJs ativos / cota"
              value={`${me.quotas.clientsUsed}/${me.quotas.clientsMax}`}
              hint={`${overviewQuery.data?.clientsCount ?? '—'} estabelecimentos`}
            />
            <KpiCard
              label="Créditos de IA"
              value={`${me.quotas.aiCreditsUsed}/${me.quotas.aiCreditsMax}`}
              tone="indigo"
            />
            <KpiCard
              label="Achados abertos"
              value={String(overviewQuery.data?.openFindings ?? 0)}
              hint={`${summaryQuery.data?.criticalCount ?? 0} críticos na competência`}
              tone="amber"
            />
          </section>

          <section
            aria-label="Semáforo da carteira"
            className="grid grid-cols-1 gap-3 tablet:grid-cols-3"
          >
            <KpiCard
              label="Clientes RED"
              value={String(semaphoreCounts.RED)}
              tone="red"
            />
            <KpiCard
              label="Clientes AMBER"
              value={String(semaphoreCounts.AMBER)}
              tone="amber"
            />
            <KpiCard
              label="Clientes GREEN"
              value={String(semaphoreCounts.GREEN)}
              tone="emerald"
            />
          </section>

          <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface2 p-4 tablet:flex-row tablet:items-center tablet:justify-between">
            <div>
              <p className="text-sm font-medium text-text">Fila aberta</p>
              <p className="mt-1 text-xs text-text3">
                Quando ativa, analistas enxergam todos os CNPJs do escritório
                (sem restrição de `client_assignments`).
              </p>
            </div>
            <Button
              type="button"
              variant={openQueue ? 'amber' : 'secondary'}
              disabled={readOnly || queueMutation.isPending}
              aria-pressed={openQueue}
              onClick={() => queueMutation.mutate(!openQueue)}
            >
              {openQueue ? 'Fila aberta: ON' : 'Fila aberta: OFF'}
            </Button>
          </section>

          <section className="flex flex-wrap gap-2">
            <Link
              href={`/app/clientes?competence=${encodeURIComponent(competence)}`}
              className="inline-flex min-h-touch items-center justify-center rounded-md bg-emerald px-4 text-sm font-semibold text-bg hover:brightness-110"
            >
              Ir para Clientes
            </Link>
            <Link
              href={`/app/pareto?competence=${encodeURIComponent(competence)}`}
              className="inline-flex min-h-touch items-center justify-center rounded-md border border-border2 bg-surface3 px-4 text-sm font-semibold text-text hover:bg-surface2"
            >
              Abrir Semáforo Pareto
            </Link>
            <Button
              type="button"
              variant="secondary"
              disabled={readOnly}
              onClick={() => setAssignmentsOpen(true)}
            >
              Gerenciar atribuições
            </Button>
          </section>

          {emptyPortfolio ? (
            <EmptyBlock
              title="Sem notas nesta competência"
              description="Faça upload de XML/ZIP em Clientes ou escolha outra competência para ver o risco da carteira."
            />
          ) : (
            <section aria-label="Faixa Pareto 80%" className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-text2">
                Concentração de risco (Pareto 80%)
              </h2>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-surface3 text-xs uppercase text-text3">
                    <tr>
                      <th className="px-3 py-2">CNPJ</th>
                      <th className="px-3 py-2">Razão social</th>
                      <th className="px-3 py-2">Risco</th>
                      <th className="px-3 py-2">Acum.</th>
                      <th className="px-3 py-2">Semáforo</th>
                      <th className="px-3 py-2">Achados</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(summaryQuery.data?.top80PercentClients ?? []).map(
                      (row) => (
                        <tr
                          key={row.clientId}
                          className="border-t border-border odd:bg-surface2/40"
                        >
                          <td className="px-3 py-2 font-mono tabular-nums text-text">
                            {formatCnpj(row.cnpj)}
                          </td>
                          <td className="max-w-[14rem] truncate px-3 py-2 text-text2">
                            {row.razaoSocial}
                          </td>
                          <td className="px-3 py-2 font-mono tabular-nums">
                            {formatBrl(row.riskBrl)}
                          </td>
                          <td className="px-3 py-2 font-mono tabular-nums">
                            {formatPercent(row.cumulativeRiskPercent)}
                          </td>
                          <td className="px-3 py-2">
                            <SemaphoreBadge semaphore={row.semaphore} />
                          </td>
                          <td className="px-3 py-2 font-mono tabular-nums">
                            {row.openFindingsCount}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section aria-label="Analistas" className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-text2">
              Equipe e risco por analista
            </h2>
            {analysts.length === 0 ? (
              <EmptyBlock
                title="Nenhum analista cadastrado"
                description="Convide analistas em Equipe para distribuir a carteira."
              />
            ) : (
              <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
                {analysts.map((analyst) => (
                  <div
                    key={analyst.id}
                    className="rounded-lg border border-border bg-surface2 px-4 py-3"
                  >
                    <p className="font-medium text-text">{analyst.name}</p>
                    <p className="text-xs text-text3">{analyst.email}</p>
                    <p className="mt-2 text-xs text-text2">
                      Status:{' '}
                      {analyst.active
                        ? analyst.invitePending
                          ? 'Convite pendente'
                          : 'Ativo'
                        : 'Inativo'}
                    </p>
                    <p className="mt-1 text-xs text-text3">
                      Use “Gerenciar atribuições” para vincular CNPJs a este
                      analista.
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <CrcDisclaimerBlock
            disclaimer={summaryQuery.data?.meta.disclaimer}
          />
        </>
      ) : null}

      <AssignmentsModal
        open={assignmentsOpen}
        onClose={() => setAssignmentsOpen(false)}
        tenantId={tenantId}
        clients={clientsQuery.data?.data ?? []}
        users={usersQuery.data?.data ?? []}
        readOnly={readOnly}
      />
    </div>
  );
}
