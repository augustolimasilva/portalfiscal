'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { CompetenceSelector } from '@/components/fiscal/competence-selector';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { KpiCard } from '@/components/fiscal/kpi-card';
import { ReadOnlyNotice } from '@/components/fiscal/read-only-notice';
import { SemaphoreBadge } from '@/components/fiscal/semaphore-badge';
import { LegalBasisPanel } from '@/components/pareto/legal-basis-panel';
import { clientsApi } from '@/lib/api/clients';
import { queryKeys } from '@/lib/api/query-keys';
import { paretoApi } from '@/lib/api/pareto';
import type { AuthMeResponse } from '@/lib/api/types';
import type { FiscalFinding, FindingStatus } from '@/lib/api/types-fiscal';
import {
  currentCompetence,
  formatBrl,
  formatCnpj,
  formatPercent,
  isValidCompetence,
} from '@/lib/format';
import {
  canUpdateFindingStatus,
  canUseAiMutations,
  canWriteFiscalActions,
  isReadOnlySession,
} from '@/lib/impersonation';
import { findingCodeLabel } from '@/lib/labels-ui';
import {
  countSemaphores,
  findingSeverityLabel,
  findingStatusLabel,
  isInPareto80Band,
  sortFindingsByRiskDesc,
} from '@/lib/pareto-ui';

type ParetoViewProps = {
  me: AuthMeResponse;
  initialCompetence?: string;
  initialClientId?: string;
};

export function ParetoView({
  me,
  initialCompetence,
  initialClientId,
}: ParetoViewProps) {
  const tenantId = me.tenant.id;
  const readOnly = isReadOnlySession(me);
  const statusLocked = !canUpdateFindingStatus(me);
  const aiLocked = !canUseAiMutations(me);
  const alertLocked = !canWriteFiscalActions(me);
  const queryClient = useQueryClient();

  const [competence, setCompetence] = useState(
    initialCompetence && isValidCompetence(initialCompetence)
      ? initialCompetence
      : currentCompetence(),
  );
  const [clientId, setClientId] = useState(initialClientId ?? '');
  const [cnpjSearch, setCnpjSearch] = useState('');
  const [severity, setSeverity] = useState('');
  const [status, setStatus] = useState('');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(
    null,
  );
  const [panelOpen, setPanelOpen] = useState(false);

  const summaryQuery = useQuery({
    queryKey: queryKeys.paretoSummary(
      tenantId,
      competence,
      clientId || undefined,
    ),
    queryFn: ({ signal }) =>
      paretoApi.summary({
        competence,
        clientId: clientId || undefined,
        signal,
      }),
  });

  const findingsQuery = useQuery({
    queryKey: queryKeys.paretoFindings(tenantId, {
      competence,
      clientId: clientId || undefined,
      severity: severity || undefined,
      status: status || undefined,
      page: 1,
      pageSize: 50,
    }),
    queryFn: ({ signal }) =>
      paretoApi.findings({
        competence,
        clientId: clientId || undefined,
        severity: severity || undefined,
        status: status || undefined,
        page: 1,
        pageSize: 50,
        signal,
      }),
  });

  const clientsQuery = useQuery({
    queryKey: queryKeys.clients(tenantId, 1, 100),
    queryFn: ({ signal }) =>
      clientsApi.list({ page: 1, pageSize: 100, signal }),
  });

  const statusMutation = useMutation({
    mutationFn: (input: {
      findingId: string;
      status: 'IN_REVIEW' | 'RESOLVED' | 'IGNORED';
    }) => paretoApi.updateStatus(input.findingId, { status: input.status }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({
        queryKey: ['pareto-findings', tenantId],
      });
      const key = queryKeys.paretoFindings(tenantId, {
        competence,
        clientId: clientId || undefined,
        severity: severity || undefined,
        status: status || undefined,
        page: 1,
        pageSize: 50,
      });
      const previous = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (old: unknown) => {
        if (!old || typeof old !== 'object' || !('data' in old)) return old;
        const typed = old as { data: FiscalFinding[] };
        return {
          ...typed,
          data: typed.data.map((row) =>
            row.id === input.findingId
              ? { ...row, status: input.status as FindingStatus }
              : row,
          ),
        };
      });
      return { previous, key };
    },
    onError: (_err, _input, context) => {
      if (context?.previous && context.key) {
        queryClient.setQueryData(context.key, context.previous);
      }
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['pareto-findings', tenantId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['pareto-summary', tenantId],
        }),
      ]);
    },
  });

  const findings = useMemo(
    () => sortFindingsByRiskDesc(findingsQuery.data?.data ?? []),
    [findingsQuery.data?.data],
  );

  const filteredClients = useMemo(() => {
    const rows = summaryQuery.data?.top80PercentClients ?? [];
    const digits = cnpjSearch.replace(/\D/g, '');
    if (!digits) return rows;
    return rows.filter((row) => row.cnpj.includes(digits));
  }, [cnpjSearch, summaryQuery.data?.top80PercentClients]);

  const semaphoreCounts = useMemo(
    () => countSemaphores(summaryQuery.data?.top80PercentClients ?? []),
    [summaryQuery.data?.top80PercentClients],
  );

  const selectedFinding =
    findings.find((row) => row.id === selectedFindingId) ?? null;

  const selectedClientRow =
    summaryQuery.data?.top80PercentClients.find(
      (row) => row.clientId === (selectedFinding?.clientId ?? clientId),
    ) ?? null;

  const loading = summaryQuery.isLoading || findingsQuery.isLoading;
  const error =
    summaryQuery.error ?? findingsQuery.error ?? clientsQuery.error;

  function openFinding(finding: FiscalFinding) {
    setSelectedFindingId(finding.id);
    setPanelOpen(true);
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <header className="flex flex-col gap-3 laptop:flex-row laptop:items-end laptop:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-text">Prioridades</h1>
          <p className="mt-1 text-sm text-text2">
            Achados ordenados por risco (R$) · faixa dos 80%
          </p>
        </div>
        <CompetenceSelector value={competence} onChange={setCompetence} />
      </header>

      <ReadOnlyNotice visible={readOnly} />
      <AuthErrorBanner error={error} />
      <AuthErrorBanner error={statusMutation.error} />

      <section className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-4">
        <KpiCard
          label="R$ em risco"
          value={formatBrl(summaryQuery.data?.totalRiskBrl)}
          tone="red"
        />
        <KpiCard
          label="Notas auditadas"
          value={String(summaryQuery.data?.totalInvoicesAudited ?? 0)}
        />
        <KpiCard
          label="Críticos / altos"
          value={String(summaryQuery.data?.criticalCount ?? 0)}
          tone="amber"
        />
        <KpiCard
          label="Crítico / Atenção / Conforme"
          value={`${semaphoreCounts.RED} / ${semaphoreCounts.AMBER} / ${semaphoreCounts.GREEN}`}
        />
      </section>

      <section className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-4">
        <label className="text-sm text-text2">
          Filtrar por CNPJ
          <input
            type="search"
            value={cnpjSearch}
            onChange={(event) => setCnpjSearch(event.target.value)}
            placeholder="Somente dígitos ou parcial"
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 font-mono text-sm tabular-nums text-text"
          />
        </label>
        <label className="text-sm text-text2">
          Estabelecimento
          <select
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            <option value="">Todos da carteira</option>
            {(clientsQuery.data?.data ?? []).map((client) => (
              <option key={client.id} value={client.id}>
                {formatCnpj(client.cnpj)} — {client.razaoSocial}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-text2">
          Severidade
          <select
            value={severity}
            onChange={(event) => setSeverity(event.target.value)}
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            <option value="">Todas</option>
            <option value="CRITICAL">Crítica</option>
            <option value="HIGH">Alta</option>
            <option value="MEDIUM">Média</option>
            <option value="LOW">Baixa</option>
            <option value="INFO">Info</option>
          </select>
        </label>
        <label className="text-sm text-text2">
          Status
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            <option value="">Ativos (padrão)</option>
            <option value="OPEN">Aberto</option>
            <option value="IN_REVIEW">Em revisão</option>
            <option value="MANUAL_REVIEW">Revisão manual</option>
            <option value="RESOLVED">Resolvido</option>
            <option value="IGNORED">Ignorado</option>
          </select>
        </label>
      </section>

      {loading ? <LoadingBlock label="Carregando Prioridades…" /> : null}

      {!loading && !error ? (
        <div className="flex min-w-0 flex-col gap-4 desktop:flex-row desktop:items-start">
          <div className="min-w-0 flex-1 space-y-4">
            <section aria-label="Ranking 80%" className="space-y-2">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-text2">
                Clientes na faixa 80%
              </h2>
              {filteredClients.length === 0 ? (
                <EmptyBlock
                  title="Sem concentração de risco"
                  description="Não há achados com risco nesta competência/filtro, ou o ranking 80% está vazio."
                />
              ) : (
                <>
                  <div className="hidden overflow-x-auto rounded-lg border border-border tablet:block">
                    <table className="min-w-full text-left text-sm">
                      <thead className="bg-surface3 text-xs uppercase text-text3">
                        <tr>
                          <th className="px-3 py-2">CNPJ</th>
                          <th className="px-3 py-2">Razão social</th>
                          <th className="px-3 py-2">Risco</th>
                          <th className="px-3 py-2">Acum.</th>
                          <th className="px-3 py-2">Faixa</th>
                          <th className="px-3 py-2">Semáforo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredClients.map((row) => (
                          <tr
                            key={row.clientId}
                            className="border-t border-border odd:bg-surface2/40"
                          >
                            <td className="px-3 py-2 font-mono tabular-nums">
                              {formatCnpj(row.cnpj)}
                            </td>
                            <td className="max-w-[12rem] truncate px-3 py-2">
                              {row.razaoSocial}
                            </td>
                            <td className="px-3 py-2 font-mono tabular-nums">
                              {formatBrl(row.riskBrl)}
                            </td>
                            <td className="px-3 py-2 font-mono tabular-nums">
                              {formatPercent(row.cumulativeRiskPercent)}
                            </td>
                            <td className="px-3 py-2">
                              {isInPareto80Band(row) ? (
                                <span className="text-xs text-indigo">
                                  Faixa 80%
                                </span>
                              ) : (
                                <span className="text-xs text-text3">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <SemaphoreBadge semaphore={row.semaphore} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <ul className="space-y-2 tablet:hidden">
                    {filteredClients.map((row) => (
                      <li
                        key={row.clientId}
                        className="rounded-lg border border-border bg-surface2 p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-mono text-sm tabular-nums">
                              {formatCnpj(row.cnpj)}
                            </p>
                            <p className="truncate text-sm text-text2">
                              {row.razaoSocial}
                            </p>
                          </div>
                          <SemaphoreBadge semaphore={row.semaphore} />
                        </div>
                        <p className="mt-2 font-mono text-sm tabular-nums">
                          {formatBrl(row.riskBrl)} ·{' '}
                          {formatPercent(row.cumulativeRiskPercent)} acum.
                        </p>
                        {isInPareto80Band(row) ? (
                          <p className="mt-1 text-xs text-indigo">
                            Faixa 80%
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            <section aria-label="Achados fiscais" className="space-y-2">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-text2">
                Achados (maior risco em R$ primeiro)
              </h2>
              {findings.length === 0 ? (
                <EmptyBlock
                  title="Nenhum achado"
                  description="Ajuste filtros ou processe um lote nesta competência."
                />
              ) : (
                <ul className="space-y-2">
                  {findings.map((finding) => {
                    const clientMeta =
                      summaryQuery.data?.top80PercentClients.find(
                        (row) => row.clientId === finding.clientId,
                      );
                    const selected = finding.id === selectedFindingId;
                    return (
                      <li key={finding.id}>
                        <button
                          type="button"
                          onClick={() => openFinding(finding)}
                          className={[
                            'flex w-full min-w-0 flex-col gap-1 rounded-lg border px-3 py-3 text-left transition',
                            selected
                              ? 'border-indigo bg-[color:var(--indigo-soft)]'
                              : 'border-border bg-surface2 hover:bg-surface3',
                          ].join(' ')}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-mono text-sm tabular-nums text-text">
                              {formatBrl(finding.riskBrl)}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              {clientMeta ? (
                                <SemaphoreBadge
                                  semaphore={clientMeta.semaphore}
                                />
                              ) : null}
                              {clientMeta && isInPareto80Band(clientMeta) ? (
                                <span className="text-xs text-indigo">
                                  Faixa 80%
                                </span>
                              ) : null}
                            </div>
                          </div>
                          <p className="text-sm font-medium text-text">
                            {finding.title}
                          </p>
                          <p className="text-xs text-text3">
                            {findingSeverityLabel(finding.severity)} ·{' '}
                            {findingStatusLabel(finding.status)} ·{' '}
                            {findingCodeLabel(finding.code)}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          {panelOpen && selectedFinding ? (
            <LegalBasisPanel
              key={selectedFinding.id}
              finding={selectedFinding}
              meta={
                findingsQuery.data?.meta ?? summaryQuery.data?.meta ?? null
              }
              clientRow={selectedClientRow}
              open={panelOpen}
              onClose={() => setPanelOpen(false)}
              readOnly={statusLocked}
              aiLocked={aiLocked}
              alertLocked={alertLocked}
              tenantId={tenantId}
              statusUpdating={statusMutation.isPending}
              onStatusChange={(nextStatus) => {
                if (statusLocked || !selectedFinding) return;
                statusMutation.mutate({
                  findingId: selectedFinding.id,
                  status: nextStatus,
                });
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
