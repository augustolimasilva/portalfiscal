'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { BatchUpload } from '@/components/clientes/batch-upload';
import { CaptureIntegrations } from '@/components/clientes/capture-integrations';
import { CompetenceSelector } from '@/components/fiscal/competence-selector';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { ReadOnlyNotice } from '@/components/fiscal/read-only-notice';
import { batchesApi } from '@/lib/api/batches';
import { clientsApi } from '@/lib/api/clients';
import { queryKeys } from '@/lib/api/query-keys';
import type { AuthMeResponse } from '@/lib/api/types';
import {
  currentCompetence,
  formatCnpj,
  isValidCompetence,
} from '@/lib/format';
import {
  canManageIntegrations,
  canMutateBatches,
  isReadOnlySession,
} from '@/lib/impersonation';
import { batchSourceDisplay, batchSourceLabel } from '@/lib/batch-source-ui';
import { batchStatusLabel } from '@/lib/pareto-ui';

type ClientesViewProps = {
  me: AuthMeResponse;
  initialCompetence?: string;
};

export function ClientesView({
  me,
  initialCompetence,
}: ClientesViewProps) {
  const tenantId = me.tenant.id;
  const readOnly = isReadOnlySession(me);
  const uploadLocked = !canMutateBatches(me);
  const showIntegrations = canManageIntegrations(me);
  const queryClient = useQueryClient();
  const [competence, setCompetence] = useState(
    initialCompetence && isValidCompetence(initialCompetence)
      ? initialCompetence
      : currentCompetence(),
  );
  const [search, setSearch] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);

  const clientsQuery = useQuery({
    queryKey: queryKeys.clients(tenantId, 1, 100),
    queryFn: ({ signal }) =>
      clientsApi.list({ page: 1, pageSize: 100, signal }),
  });

  const clients = useMemo(() => {
    const rows = clientsQuery.data?.data ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((client) => {
      const haystack = [
        client.cnpj,
        formatCnpj(client.cnpj),
        client.razaoSocial,
        client.nomeFantasia ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [clientsQuery.data?.data, search]);

  const effectiveClientId =
    selectedClientId && clients.some((c) => c.id === selectedClientId)
      ? selectedClientId
      : (clients[0]?.id ?? null);

  const batchesQuery = useQuery({
    queryKey: queryKeys.batches(tenantId, {
      clientId: effectiveClientId ?? undefined,
      competence,
      page: 1,
    }),
    queryFn: ({ signal }) =>
      batchesApi.list({
        page: 1,
        pageSize: 10,
        clientId: effectiveClientId ?? undefined,
        competence,
        signal,
      }),
    enabled: Boolean(effectiveClientId),
  });

  const roleHint =
    me.user.role === 'FISCAL_ANALYST' && !me.tenant.openQueueEnabled
      ? 'Você enxerga apenas os CNPJs atribuídos à sua carteira.'
      : me.user.role === 'FISCAL_ANALYST' && me.tenant.openQueueEnabled
        ? 'Fila aberta ativa: você enxerga todos os estabelecimentos do escritório.'
        : 'Carteira completa do escritório.';

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <header className="flex flex-col gap-3 laptop:flex-row laptop:items-end laptop:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-text">
            Carteira de estabelecimentos
          </h1>
          <p className="mt-1 text-sm text-text2">{roleHint}</p>
        </div>
        <CompetenceSelector value={competence} onChange={setCompetence} />
      </header>

      <ReadOnlyNotice visible={readOnly} />
      <AuthErrorBanner error={clientsQuery.error} />

      <div className="grid grid-cols-1 gap-6 desktop:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <section className="min-w-0 space-y-3" aria-label="Lista de clientes">
          <label className="block text-sm text-text2">
            Buscar CNPJ ou razão social
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Digite para filtrar…"
              className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
            />
          </label>

          {clientsQuery.isLoading ? (
            <LoadingBlock label="Carregando carteira…" />
          ) : clients.length === 0 ? (
            <EmptyBlock
              title="Nenhum estabelecimento encontrado"
              description="Cadastre um CNPJ ou ajuste a busca / carteira atribuída."
            />
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
              {clients.map((client) => {
                const selected = client.id === effectiveClientId;
                return (
                  <li key={client.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedClientId(client.id)}
                      className={[
                        'flex min-h-touch w-full flex-col items-start gap-0.5 px-3 py-3 text-left transition',
                        selected
                          ? 'bg-[color:var(--indigo-soft)]'
                          : 'bg-surface2 hover:bg-surface3',
                      ].join(' ')}
                    >
                      <span className="font-mono text-sm tabular-nums text-text">
                        {formatCnpj(client.cnpj)}
                      </span>
                      <span className="truncate text-sm text-text2">
                        {client.razaoSocial}
                      </span>
                      <span className="text-xs text-text3">
                        {client.taxRegime.replaceAll('_', ' ')}
                        {client.uf ? ` · ${client.uf}` : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="min-w-0 space-y-4">
          <BatchUpload
            clientId={effectiveClientId}
            competence={competence}
            readOnly={uploadLocked}
            onUploaded={() => {
              void queryClient.invalidateQueries({
                queryKey: ['batches', tenantId],
              });
            }}
            onBatchSettled={() => {
              void queryClient.invalidateQueries({
                queryKey: ['batches', tenantId],
              });
            }}
          />

          {showIntegrations ? (
            <CaptureIntegrations
              tenantId={tenantId}
              clientId={effectiveClientId}
              locked={readOnly}
            />
          ) : null}

          <section aria-label="Lotes recentes" className="space-y-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-text2">
              Lotes recentes
            </h2>
            <AuthErrorBanner error={batchesQuery.error} />
            {batchesQuery.isLoading ? (
              <LoadingBlock label="Carregando lotes…" />
            ) : (batchesQuery.data?.data.length ?? 0) === 0 ? (
              <EmptyBlock
                title="Nenhum lote nesta competência"
                description="Envie um XML ou ZIP para iniciar a auditoria RTC."
              />
            ) : (
              <ul className="space-y-2">
                {(batchesQuery.data?.data ?? []).map((batch) => (
                  <li
                    key={batch.id}
                    className="rounded-md border border-border bg-surface2 px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-text">
                        {batchSourceLabel(batch.source)}
                      </p>
                      <p className="text-xs text-text2">
                        {batchStatusLabel(batch.status)}
                      </p>
                    </div>
                    <p className="mt-1 text-xs text-text2">
                      {batchSourceDisplay(batch.source)} · Competência{' '}
                      {batch.competence}
                    </p>
                    <p className="mt-1 font-mono text-sm tabular-nums text-text">
                      {batch.processedFiles}/{batch.totalFiles} ·{' '}
                      {batch.failedFiles} falhas
                      {batch.status === 'FAILED'
                        ? ''
                        : ` · ${batch.percent}%`}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
