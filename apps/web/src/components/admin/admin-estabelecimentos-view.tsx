'use client';

import { startImpersonationRequestSchema } from '@saas-fiscal/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { FormField, TextInput } from '@/components/auth/form-field';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { Button } from '@/components/ui/button';
import { canImpersonate } from '@/lib/admin-nav';
import {
  adminApi,
  type AdminEstablishmentErrorRow,
  type AdminEstablishmentRow,
} from '@/lib/api/admin';
import { impersonationApi } from '@/lib/api/auth';
import { queryKeys } from '@/lib/api/query-keys';
import type { PlatformMeResponse } from '@/lib/api/types';
import { batchSourceLabel } from '@/lib/batch-source-ui';
import { formatCnpj, formatIsoDateTime } from '@/lib/format';
import { batchStatusLabel } from '@/lib/pareto-ui';

const SOURCE_OPTIONS = [
  '',
  'UPLOAD_ZIP',
  'UPLOAD_XML',
  'SIEG',
  'QIVE',
  'FOCUS_NFE',
  'NUVEM_FISCAL',
  'PUBLIC_API',
] as const;

const STATUS_OPTIONS = [
  '',
  'QUEUED',
  'PROCESSING',
  'COMPLETED',
  'PARTIAL_ERROR',
  'FAILED',
] as const;

type AdminEstabelecimentosViewProps = {
  me: PlatformMeResponse;
};

export function AdminEstabelecimentosView({
  me,
}: AdminEstabelecimentosViewProps) {
  const impersonateOk = canImpersonate(me.user.role);
  const [tenantId, setTenantId] = useState('');
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [status, setStatus] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const [errorsFor, setErrorsFor] = useState<AdminEstablishmentRow | null>(
    null,
  );
  const [reprocessBatchId, setReprocessBatchId] = useState<string | null>(null);
  const [impersonateRow, setImpersonateRow] =
    useState<AdminEstablishmentRow | null>(null);
  const [impersonateReason, setImpersonateReason] = useState('');
  const [impersonateStarted, setImpersonateStarted] = useState<{
    tenantName: string;
    expiresAt: string;
  } | null>(null);

  const listQuery = useQuery({
    queryKey: queryKeys.adminEstablishments({
      tenantId,
      search,
      source,
      status,
      page: 1,
    }),
    queryFn: ({ signal }) =>
      adminApi.listEstablishments({
        tenantId: tenantId || undefined,
        search: search || undefined,
        source: source || undefined,
        status: status || undefined,
        pageSize: 25,
        signal,
      }),
  });

  const errorsQuery = useQuery({
    queryKey: queryKeys.adminEstablishmentErrors(errorsFor?.clientId ?? '', {
      scope: 'month',
    }),
    queryFn: ({ signal }) =>
      adminApi.listEstablishmentErrors(errorsFor!.clientId, {
        scope: 'month',
        signal,
      }),
    enabled: Boolean(errorsFor?.clientId),
  });

  const reprocessMutation = useMutation({
    mutationFn: (batchId: string) => adminApi.reprocessBatch(batchId),
    onSuccess: () => {
      setReprocessBatchId(null);
      setActionError(null);
      void listQuery.refetch();
    },
    onError: (error) => {
      setActionError(error);
      setReprocessBatchId(null);
    },
  });

  const impersonateMutation = useMutation({
    mutationFn: (input: { tenantId: string; reason: string }) =>
      impersonationApi.start(input.tenantId, {
        reason: input.reason,
        mode: 'READ_ONLY',
      }),
    onSuccess: (result) => {
      setImpersonateRow(null);
      setImpersonateStarted({
        tenantName: result.tenantName,
        expiresAt: result.expiresAt,
      });
    },
    onError: (error) => setActionError(error),
  });

  return (
    <div className="space-y-6" data-testid="admin-estabelecimentos">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-text">
          Processamento por estabelecimento
        </h1>
        <p className="text-sm text-text2">
          RF-24 — monitoramento operacional por CNPJ matriz/filial.
        </p>
      </div>

      <AuthErrorBanner error={actionError} />

      {impersonateStarted ? (
        <div className="space-y-3 rounded-md border border-amber bg-[color:var(--amber-soft)] p-3">
          <p className="text-sm text-text">
            Sessão ativa em <strong>{impersonateStarted.tenantName}</strong>{' '}
            até{' '}
            <span className="font-mono">
              {new Date(impersonateStarted.expiresAt).toLocaleString('pt-BR')}
            </span>
            .
          </p>
          <Link
            href="/app"
            className="inline-flex min-h-touch items-center justify-center rounded-md bg-amber px-4 text-sm font-semibold text-bg"
          >
            Abrir portal do escritório
          </Link>
        </div>
      ) : null}

      <div className="grid gap-2 tablet:grid-cols-2 desktop:grid-cols-4">
        <TextInput
          value={tenantId}
          onChange={(e) => setTenantId(e.target.value)}
          placeholder="UUID do escritório"
          aria-label="Filtrar por escritório"
          mono
        />
        <TextInput
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="CNPJ ou razão social"
          aria-label="Buscar estabelecimento"
        />
        <select
          className="min-h-touch rounded-md border border-border bg-surface2 px-3 text-sm"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          aria-label="Filtrar por origem"
        >
          {SOURCE_OPTIONS.map((value) => (
            <option key={value || 'all'} value={value}>
              {value ? batchSourceLabel(value) : 'Todas as origens'}
            </option>
          ))}
        </select>
        <select
          className="min-h-touch rounded-md border border-border bg-surface2 px-3 text-sm"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Filtrar por status"
        >
          {STATUS_OPTIONS.map((value) => (
            <option key={value || 'all'} value={value}>
              {value ? batchStatusLabel(value) : 'Todos os status'}
            </option>
          ))}
        </select>
      </div>

      {listQuery.isLoading ? (
        <LoadingBlock label="Carregando estabelecimentos…" />
      ) : listQuery.isError ? (
        <div className="space-y-3">
          <AuthErrorBanner error={listQuery.error} />
          <Button
            type="button"
            variant="secondary"
            onClick={() => void listQuery.refetch()}
          >
            Tentar novamente
          </Button>
        </div>
      ) : (listQuery.data?.data.length ?? 0) === 0 ? (
        <EmptyBlock
          title="Nenhum estabelecimento encontrado com estes filtros."
          description="Ajuste escritório, CNPJ, origem ou status."
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto laptop:block">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-border text-text2">
                <tr>
                  <th className="sticky left-0 bg-bg px-2 py-2 font-medium">
                    Estabelecimento
                  </th>
                  <th className="px-2 py-2 font-medium">Escritório</th>
                  <th className="px-2 py-2 font-medium">Origem</th>
                  <th className="px-2 py-2 font-medium">XMLs/mês</th>
                  <th className="px-2 py-2 font-medium">Último lote</th>
                  <th className="px-2 py-2 font-medium">Latência RTC</th>
                  <th className="px-2 py-2 font-medium">IA</th>
                  <th className="px-2 py-2 font-medium">Erros</th>
                  <th className="px-2 py-2 font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {(listQuery.data?.data ?? []).map((row) => (
                  <tr key={row.clientId} className="border-b border-border/60">
                    <td className="sticky left-0 bg-bg px-2 py-2">
                      <p className="font-medium">{row.razaoSocial}</p>
                      <p className="font-mono text-xs text-text3">
                        {formatCnpj(row.cnpj)} · {row.establishmentType}
                      </p>
                    </td>
                    <td className="px-2 py-2">{row.tenantName}</td>
                    <td className="px-2 py-2">
                      {batchSourceLabel(row.captureSource)}
                    </td>
                    <td className="px-2 py-2 font-mono tabular-nums">
                      {row.xmlsProcessedMonth}
                    </td>
                    <td className="px-2 py-2">
                      {row.lastBatchStatus
                        ? batchStatusLabel(row.lastBatchStatus)
                        : '—'}
                      <span className="block font-mono text-xs text-text3">
                        {formatIsoDateTime(row.lastBatchAt)}
                      </span>
                    </td>
                    <td className="px-2 py-2 font-mono tabular-nums">
                      {row.avgRtcLatencyMs != null
                        ? `${row.avgRtcLatencyMs} ms`
                        : '—'}
                    </td>
                    <td className="px-2 py-2 font-mono tabular-nums">
                      {row.aiCreditsMonth}
                    </td>
                    <td className="px-2 py-2 font-mono tabular-nums">
                      {row.queueErrorsCount}
                    </td>
                    <td className="px-2 py-2">
                      <RowActions
                        row={row}
                        impersonateOk={impersonateOk}
                        onInspect={() => setErrorsFor(row)}
                        onReprocess={() =>
                          row.lastBatchId
                            ? setReprocessBatchId(row.lastBatchId)
                            : null
                        }
                        onImpersonate={() => {
                          setImpersonateRow(row);
                          setImpersonateReason('');
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2 laptop:hidden">
            {(listQuery.data?.data ?? []).map((row) => (
              <li
                key={row.clientId}
                className="space-y-2 rounded-md border border-border bg-surface2 px-3 py-3 text-sm"
              >
                <p className="font-medium">{row.razaoSocial}</p>
                <p className="font-mono text-xs text-text3">
                  {formatCnpj(row.cnpj)} · {row.establishmentType}
                </p>
                <p>{row.tenantName}</p>
                <p>Origem: {batchSourceLabel(row.captureSource)}</p>
                <p className="font-mono text-xs tabular-nums text-text2">
                  {row.xmlsProcessedMonth} XMLs · IA {row.aiCreditsMonth} ·
                  erros {row.queueErrorsCount}
                  {row.avgRtcLatencyMs != null
                    ? ` · ${row.avgRtcLatencyMs} ms`
                    : ''}
                </p>
                <RowActions
                  row={row}
                  impersonateOk={impersonateOk}
                  onInspect={() => setErrorsFor(row)}
                  onReprocess={() =>
                    row.lastBatchId ? setReprocessBatchId(row.lastBatchId) : null
                  }
                  onImpersonate={() => {
                    setImpersonateRow(row);
                    setImpersonateReason('');
                  }}
                />
              </li>
            ))}
          </ul>
        </>
      )}

      {errorsFor ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
        >
          <div className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-xl border border-border bg-bg2 p-4">
            <h2 className="text-lg font-semibold text-text">
              Erros — {errorsFor.razaoSocial}
            </h2>
            {errorsQuery.isLoading ? (
              <LoadingBlock label="Carregando erros…" />
            ) : errorsQuery.isError ? (
              <AuthErrorBanner error={errorsQuery.error} />
            ) : (errorsQuery.data?.data.length ?? 0) === 0 ? (
              <EmptyBlock
                title="Nenhum erro no período."
                description="Não há lotes ou jobs de captura com falha neste mês."
              />
            ) : (
              <ul className="space-y-2">
                {(errorsQuery.data?.data ?? []).map(
                  (item: AdminEstablishmentErrorRow) => (
                    <li
                      key={`${item.kind}-${item.id}`}
                      className="rounded-md border border-border bg-surface2 px-3 py-2 text-sm"
                    >
                      <p className="font-medium">
                        {item.kind === 'BATCH' ? 'Lote' : 'Captura'} ·{' '}
                        {batchStatusLabel(item.status)}
                      </p>
                      <p className="text-xs text-text2">
                        {batchSourceLabel(item.source)} ·{' '}
                        {formatIsoDateTime(item.createdAt)}
                      </p>
                      <p className="mt-1 break-words text-text3">
                        {item.errorMessage ?? 'Sem mensagem de erro.'}
                      </p>
                    </li>
                  ),
                )}
              </ul>
            )}
            <Button type="button" variant="ghost" onClick={() => setErrorsFor(null)}>
              Fechar
            </Button>
          </div>
        </div>
      ) : null}

      {reprocessBatchId ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
        >
          <div className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-bg2 p-4">
            <h2 className="text-lg font-semibold text-text">Reprocessar lote</h2>
            <p className="text-sm text-text2">
              Reprocessar o lote? Os documentos serão processados novamente, sem
              duplicar notas já registradas.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={reprocessMutation.isPending}
                onClick={() => reprocessMutation.mutate(reprocessBatchId)}
              >
                {reprocessMutation.isPending ? 'Enfileirando…' : 'Reprocessar'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setReprocessBatchId(null)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {impersonateRow ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
        >
          <div className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-bg2 p-4">
            <h2 className="text-lg font-semibold text-text">
              Impersonar {impersonateRow.tenantName}
            </h2>
            <FormField label="Motivo (mín. 10 caracteres)" htmlFor="rf24-reason">
              <TextInput
                id="rf24-reason"
                value={impersonateReason}
                onChange={(e) => setImpersonateReason(e.target.value)}
              />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={impersonateMutation.isPending}
                onClick={() => {
                  const parsed = startImpersonationRequestSchema.safeParse({
                    reason: impersonateReason.trim(),
                    mode: 'READ_ONLY',
                  });
                  if (!parsed.success) {
                    setActionError({
                      code: 'VALIDATION_FAILED',
                      message: 'Informe um motivo com pelo menos 10 caracteres.',
                      correlationId: 'client',
                      status: 400,
                    });
                    return;
                  }
                  impersonateMutation.mutate({
                    tenantId: impersonateRow.tenantId,
                    reason: parsed.data.reason,
                  });
                }}
              >
                Iniciar impersonação
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setImpersonateRow(null)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RowActions({
  row,
  impersonateOk,
  onInspect,
  onReprocess,
  onImpersonate,
}: {
  row: AdminEstablishmentRow;
  impersonateOk: boolean;
  onInspect: () => void;
  onReprocess: () => void;
  onImpersonate: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="secondary" className="px-3" onClick={onInspect}>
        Inspecionar erros
      </Button>
      {row.lastBatchId ? (
        <Button type="button" variant="secondary" className="px-3" onClick={onReprocess}>
          Reprocessar lote
        </Button>
      ) : null}
      {impersonateOk ? (
        <Button type="button" variant="amber" className="px-3" onClick={onImpersonate}>
          Impersonar escritório
        </Button>
      ) : null}
    </div>
  );
}
