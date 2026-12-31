'use client';

import { type CreateCbsReconciliationRequest } from '@saas-fiscal/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { CompetenceSelector } from '@/components/fiscal/competence-selector';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { ReadOnlyNotice } from '@/components/fiscal/read-only-notice';
import { Button } from '@/components/ui/button';
import { clientsApi } from '@/lib/api/clients';
import { queryKeys } from '@/lib/api/query-keys';
import { reconciliationsApi } from '@/lib/api/reconciliations';
import { reportsApi } from '@/lib/api/reports';
import type { AuthMeResponse } from '@/lib/api/types';
import type {
  CbsReconciliationCreateResponse,
  ReconciliationRowResult,
} from '@/lib/api/types-fiscal';
import {
  currentCompetence,
  formatBrl,
  formatCnpj,
  formatIsoDateTime,
  isValidCompetence,
} from '@/lib/format';
import {
  canWriteFiscalActions,
  isReadOnlySession,
} from '@/lib/impersonation';

type ApuracaoViewProps = {
  me: AuthMeResponse;
  initialCompetence?: string;
  initialClientId?: string;
};

type StatusFilter = 'ALL' | ReconciliationRowResult['status'];

function statusLabel(status: ReconciliationRowResult['status']): string {
  if (status === 'CONCILIADA') return 'Conciliada';
  if (status === 'DIVERGENTE') return 'Divergente';
  return 'Ausente no sistema';
}

function statusTone(status: ReconciliationRowResult['status']): string {
  if (status === 'CONCILIADA') return 'text-emerald';
  if (status === 'DIVERGENTE') return 'text-amber';
  return 'text-[color:var(--red)]';
}

export function ApuracaoView({
  me,
  initialCompetence,
  initialClientId,
}: ApuracaoViewProps) {
  const tenantId = me.tenant.id;
  const readOnly = isReadOnlySession(me);
  const writeLocked = !canWriteFiscalActions(me);
  const queryClient = useQueryClient();

  const [competence, setCompetence] = useState(
    initialCompetence && isValidCompetence(initialCompetence)
      ? initialCompetence
      : currentCompetence(),
  );
  const [clientId, setClientId] = useState(initialClientId ?? '');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [latest, setLatest] = useState<CbsReconciliationCreateResponse | null>(
    null,
  );
  const [pdfMessage, setPdfMessage] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const clientsQuery = useQuery({
    queryKey: queryKeys.clients(tenantId, 1, 100),
    queryFn: ({ signal }) =>
      clientsApi.list({ page: 1, pageSize: 100, signal }),
  });

  const clients = clientsQuery.data?.data ?? [];
  const activeClientId = clientId || clients[0]?.id || '';

  const historyQuery = useQuery({
    queryKey: queryKeys.reconciliations(tenantId, {
      clientId: activeClientId || undefined,
      competence,
      page: 1,
    }),
    queryFn: ({ signal }) =>
      reconciliationsApi.list({
        page: 1,
        pageSize: 20,
        clientId: activeClientId || undefined,
        competence,
        signal,
      }),
    enabled: Boolean(activeClientId),
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!activeClientId) throw new Error('Selecione um estabelecimento');
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        throw new Error('JSON inválido');
      }
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Payload JSON inválido');
      }
      return reconciliationsApi.createCbs({
        clientId: activeClientId,
        competence,
        payload: parsed as CreateCbsReconciliationRequest['payload'],
      });
    },
    onSuccess: async (data) => {
      setLatest(data);
      setPdfMessage(null);
      await queryClient.invalidateQueries({
        queryKey: ['reconciliations', tenantId],
      });
    },
  });

  const pdfMutation = useMutation({
    mutationFn: (reconciliationId: string) => {
      if (!activeClientId) throw new Error('Selecione um estabelecimento');
      return reportsApi.generate({
        clientId: activeClientId,
        competence,
        type: 'APURACAO_ASSISTIDA_PDF',
        reconciliationId,
        title: `Apuração Assistida CBS · ${competence}`,
        includeAiSummary: false,
      });
    },
    onSuccess: (result) => {
      setPdfMessage(
        'PDF executivo enfileirado. Acompanhe em Relatórios.',
      );
      void queryClient.invalidateQueries({
        queryKey: ['reports', tenantId],
      });
    },
  });

  const rows = useMemo(() => {
    const all = latest?.summary.rows ?? [];
    if (statusFilter === 'ALL') return all;
    return all.filter((row) => row.status === statusFilter);
  }, [latest, statusFilter]);

  const error =
    clientsQuery.error ??
    historyQuery.error ??
    uploadMutation.error ??
    pdfMutation.error;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <header className="flex flex-col gap-3 laptop:flex-row laptop:items-end laptop:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-text">
            Apuração Assistida CBS
          </h1>
          <p className="mt-1 text-sm text-text2">
            Cruzamento do JSON oficial com os XMLs auditados por chave de acesso
            (44 dígitos).
          </p>
        </div>
        <CompetenceSelector value={competence} onChange={setCompetence} />
      </header>

      <ReadOnlyNotice visible={readOnly} />
      <AuthErrorBanner error={error} />

      <section className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
        <label className="text-sm text-text2">
          Estabelecimento (CNPJ)
          <select
            value={activeClientId}
            onChange={(event) => {
              setClientId(event.target.value);
              setLatest(null);
            }}
            data-testid="apuracao-client"
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            {clients.length === 0 ? (
              <option value="">Nenhum CNPJ disponível</option>
            ) : null}
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {formatCnpj(client.cnpj)} — {client.razaoSocial}
              </option>
            ))}
          </select>
        </label>

        {!writeLocked ? (
          <div className="text-sm text-text2">
            <p className="font-medium text-text">Enviar arquivo da Apuração Assistida</p>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              data-testid="apuracao-upload"
              disabled={uploadMutation.isPending || !activeClientId}
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) {
                  setSelectedFileName(null);
                  return;
                }
                setSelectedFileName(file.name);
                uploadMutation.mutate(file);
              }}
            />
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={uploadMutation.isPending || !activeClientId}
                data-testid="apuracao-upload-button"
                onClick={() => fileInputRef.current?.click()}
              >
                Escolher arquivo
              </Button>
              <span
                className="min-w-0 truncate text-xs text-text3"
                data-testid="apuracao-upload-filename"
              >
                {selectedFileName ?? 'Nenhum arquivo selecionado'}
              </span>
            </div>
          </div>
        ) : (
          <p className="self-end text-xs text-amber" data-testid="apuracao-upload-locked">
            Envio bloqueado para visualizador / sessão somente leitura.
          </p>
        )}
      </section>

      {uploadMutation.isPending ? (
        <LoadingBlock label="Processando batimento CBS…" />
      ) : null}

      {latest ? (
        <section className="space-y-4" data-testid="apuracao-result">
          <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2 desktop:grid-cols-4">
            <Kpi label="Conciliadas" value={String(latest.matchedCount)} />
            <Kpi label="Divergentes" value={String(latest.divergentCount)} />
            <Kpi
              label="Ausentes no sistema"
              value={String(latest.missingInSystemCount)}
            />
            <Kpi label="Risco total" value={formatBrl(latest.totalRiskBrl)} />
          </div>

          <div
            className="rounded-md border border-border bg-surface2 px-3 py-3"
            data-testid="apuracao-source-code"
          >
            <p className="text-sm font-medium text-text">
              Código do relatório de origem
            </p>
            <p className="mt-1 text-xs text-text3">
              Use este código em Relatórios para gerar o PDF da Apuração.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code
                className="min-w-0 flex-1 break-all rounded-md border border-border2 bg-surface3 px-2 py-2 font-mono text-xs text-text"
                data-testid="apuracao-source-code-value"
              >
                {latest.id}
              </code>
              <Button
                type="button"
                variant="secondary"
                data-testid="apuracao-source-code-copy"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(latest.id);
                    setCopyMessage('Código copiado.');
                  } catch {
                    setCopyMessage('Não foi possível copiar. Selecione o código manualmente.');
                  }
                }}
              >
                Copiar
              </Button>
            </div>
            {copyMessage ? (
              <p className="mt-2 text-xs text-emerald" data-testid="apuracao-copy-ok">
                {copyMessage}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                ['ALL', 'Todas'],
                ['CONCILIADA', 'Conciliadas'],
                ['DIVERGENTE', 'Divergentes'],
                ['AUSENTE_NO_SISTEMA', 'Ausentes no sistema'],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                variant={statusFilter === value ? 'primary' : 'secondary'}
                data-testid={`apuracao-filter-${value}`}
                onClick={() => setStatusFilter(value)}
              >
                {label}
              </Button>
            ))}
            {!writeLocked ? (
              <Button
                type="button"
                variant="secondary"
                disabled={pdfMutation.isPending}
                data-testid="apuracao-generate-pdf"
                onClick={() => pdfMutation.mutate(latest.id)}
              >
                {pdfMutation.isPending
                  ? 'Gerando…'
                  : 'Gerar PDF Executivo de 1 Página'}
              </Button>
            ) : null}
          </div>

          {pdfMessage ? (
            <p className="text-sm text-emerald" data-testid="apuracao-pdf-ok">
              {pdfMessage}
            </p>
          ) : null}

          <div className="hidden overflow-x-auto rounded-lg border border-border tablet:block">
            <table className="min-w-[48rem] w-full text-left text-sm">
              <thead className="bg-surface3 text-text3">
                <tr>
                  <th className="px-3 py-2">Chave de acesso</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Apurado</th>
                  <th className="px-3 py-2">Declarado</th>
                  <th className="px-3 py-2">Diferença</th>
                  <th className="px-3 py-2">Risco</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.chave} className="border-t border-border">
                    <td className="px-3 py-2 font-mono text-xs tabular-nums text-text">
                      {row.chave}
                    </td>
                    <td className={`px-3 py-2 ${statusTone(row.status)}`}>
                      {statusLabel(row.status)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums">
                      {formatBrl(row.apuradoCbsBrl)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums">
                      {formatBrl(row.declaradoCbsBrl)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums">
                      {formatBrl(row.diffBrl)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums">
                      {formatBrl(row.riskBrl)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="space-y-2 tablet:hidden" data-testid="apuracao-cards">
            {rows.map((row) => (
              <li
                key={row.chave}
                className="rounded-md border border-border bg-surface2 px-3 py-3"
              >
                <p className="break-all font-mono text-xs tabular-nums text-text">
                  {row.chave}
                </p>
                <p className={`mt-1 text-sm ${statusTone(row.status)}`}>
                  {statusLabel(row.status)}
                </p>
                <p className="mt-1 font-mono text-sm tabular-nums text-text2">
                  Apurado {formatBrl(row.apuradoCbsBrl)} · Declarado{' '}
                  {formatBrl(row.declaradoCbsBrl)} · Risco{' '}
                  {formatBrl(row.riskBrl)}
                </p>
              </li>
            ))}
          </ul>

          {rows.length === 0 ? (
            <EmptyBlock
              title="Nenhuma linha neste filtro"
              description="Ajuste o filtro de status ou envie outro arquivo."
            />
          ) : null}
        </section>
      ) : null}

      <section aria-label="Batimentos anteriores" className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-text2">
          Batimentos anteriores
        </h2>
        {historyQuery.isLoading ? (
          <LoadingBlock label="Carregando histórico…" />
        ) : (historyQuery.data?.data.length ?? 0) === 0 ? (
            <EmptyBlock
              title="Nenhum batimento nesta competência"
              description="Envie o arquivo oficial da Apuração Assistida CBS."
            />
          ) : (
          <ul className="space-y-2" data-testid="apuracao-history">
            {(historyQuery.data?.data ?? []).map((row) => (
              <li
                key={row.id}
                className="rounded-md border border-border bg-surface2 px-3 py-2"
                data-testid={`apuracao-history-item-${row.id}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-xs tabular-nums text-text3">
                    {formatCnpj(row.cnpj)} · {row.competence}
                  </p>
                  <p className="text-xs text-text3">
                    {formatIsoDateTime(row.createdAt)}
                  </p>
                </div>
                <p className="mt-1 text-sm text-text">
                  {row.matchedCount} conciliadas · {row.divergentCount}{' '}
                  divergentes · {row.missingInSystemCount} ausentes · risco{' '}
                  <span className="font-mono tabular-nums">
                    {formatBrl(row.totalRiskBrl)}
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <code
                    className="min-w-0 flex-1 break-all rounded-md border border-border2 bg-surface3 px-2 py-2 font-mono text-xs text-text"
                    data-testid={`apuracao-history-source-code-${row.id}`}
                  >
                    {row.id}
                  </code>
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid={`apuracao-history-copy-${row.id}`}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(row.id);
                        setCopyMessage('Código copiado.');
                      } catch {
                        setCopyMessage(
                          'Não foi possível copiar. Selecione o código manualmente.',
                        );
                      }
                    }}
                  >
                    Copiar
                  </Button>
                  {!writeLocked ? (
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={pdfMutation.isPending}
                      data-testid={`apuracao-history-pdf-${row.id}`}
                      onClick={() => {
                        setClientId(row.clientId);
                        pdfMutation.mutate(row.id);
                      }}
                    >
                      Gerar PDF Executivo
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface2 px-3 py-3">
      <p className="text-xs uppercase tracking-wide text-text3">{label}</p>
      <p className="mt-1 font-mono text-lg tabular-nums text-text">{value}</p>
    </div>
  );
}
