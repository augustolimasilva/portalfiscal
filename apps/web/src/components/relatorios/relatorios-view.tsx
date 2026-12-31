'use client';

import { type ReportTypeName } from '@saas-fiscal/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { AuthErrorBanner } from '@/components/auth/auth-error';
import { CompetenceSelector } from '@/components/fiscal/competence-selector';
import { EmptyBlock, LoadingBlock } from '@/components/fiscal/loading-block';
import { ReadOnlyNotice } from '@/components/fiscal/read-only-notice';
import {
  AlertConfirmModal,
  type AlertConfirmDefaults,
} from '@/components/notifications/alert-confirm-modal';
import { Button } from '@/components/ui/button';
import { clientsApi } from '@/lib/api/clients';
import { queryKeys } from '@/lib/api/query-keys';
import { reportsApi } from '@/lib/api/reports';
import type { AuthMeResponse } from '@/lib/api/types';
import type { ReportListItem } from '@/lib/api/types-fiscal';
import {
  currentCompetence,
  formatCnpj,
  formatIsoDateTime,
  isValidCompetence,
} from '@/lib/format';
import {
  canWriteFiscalActions,
  isReadOnlySession,
} from '@/lib/impersonation';
import {
  reportAuthorLabel,
  reportDeliveryStatusLabel,
  reportKpiLabel,
  reportKpiValue,
  sanitizeReportPreviewLine,
} from '@/lib/labels-ui';

const REPORT_TYPES: Array<{ value: ReportTypeName; label: string }> = [
  { value: 'APURACAO_ASSISTIDA_PDF', label: 'Apuração Assistida (PDF)' },
  { value: 'PRECIFICACAO_2027_PDF', label: 'Precificação 2027 (PDF)' },
  { value: 'SIMPLES_VS_REGULAR_PDF', label: 'Simples vs Regular (PDF)' },
  { value: 'PRECIFICACAO_2027_ERP_CSV', label: 'Precificação ERP (CSV)' },
  { value: 'PRECIFICACAO_2027_ERP_XLSX', label: 'Precificação ERP (XLSX)' },
];

type RelatoriosViewProps = {
  me: AuthMeResponse;
  initialCompetence?: string;
  initialClientId?: string;
};

function isReportStillProcessing(row: ReportListItem): boolean {
  return row.deliveryStatus === 'QUEUED' && !row.generationError;
}

function typeLabel(type: ReportTypeName): string {
  return REPORT_TYPES.find((row) => row.value === type)?.label ?? type;
}

function sourceIdLabel(type: ReportTypeName): string {
  if (type === 'APURACAO_ASSISTIDA_PDF') return 'Código do relatório de origem';
  if (type === 'SIMPLES_VS_REGULAR_PDF') {
    return 'Código da simulação Simples';
  }
  return 'Código da simulação de Precificação';
}

function sourceIdHint(type: ReportTypeName): string {
  if (type === 'APURACAO_ASSISTIDA_PDF') {
    return 'Na Apuração Assistida, após o batimento, use o campo “Código do relatório de origem” e o botão Copiar.';
  }
  if (type === 'SIMPLES_VS_REGULAR_PDF') {
    return 'Cole o código da simulação salva em Simples vs Regular.';
  }
  return 'Cole o código da simulação salva em Precificação.';
}

export function RelatoriosView({
  me,
  initialCompetence,
  initialClientId,
}: RelatoriosViewProps) {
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
  const [typeFilter, setTypeFilter] = useState<ReportTypeName | ''>('');
  const [generateType, setGenerateType] =
    useState<ReportTypeName>('APURACAO_ASSISTIDA_PDF');
  const [sourceId, setSourceId] = useState('');
  const [includeAiSummary, setIncludeAiSummary] = useState(false);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [editableSummary, setEditableSummary] = useState('');
  const [previewOpenMobile, setPreviewOpenMobile] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const [alertDefaults, setAlertDefaults] =
    useState<AlertConfirmDefaults | null>(null);
  const [generateMessage, setGenerateMessage] = useState<string | null>(null);
  const [downloadErrorByReportId, setDownloadErrorByReportId] = useState<
    Record<string, unknown>
  >({});

  const clientsQuery = useQuery({
    queryKey: queryKeys.clients(tenantId, 1, 100),
    queryFn: ({ signal }) =>
      clientsApi.list({ page: 1, pageSize: 100, signal }),
  });

  const clients = clientsQuery.data?.data ?? [];
  const activeClientId = clientId || clients[0]?.id || '';

  const reportsQuery = useQuery({
    queryKey: queryKeys.reports(tenantId, {
      clientId: activeClientId || undefined,
      competence,
      type: typeFilter || undefined,
      page: 1,
    }),
    queryFn: ({ signal }) =>
      reportsApi.list({
        page: 1,
        pageSize: 30,
        clientId: activeClientId || undefined,
        competence,
        type: typeFilter || undefined,
        signal,
      }),
    refetchInterval: (query) => {
      const rows = query.state.data?.data ?? [];
      // generationError + QUEUED = terminal (enum sem FAILED); não pollar.
      return rows.some((row) => isReportStillProcessing(row)) ? 2500 : false;
    },
  });

  const reports = reportsQuery.data?.data ?? [];
  const effectiveReportId =
    selectedReportId && reports.some((row) => row.id === selectedReportId)
      ? selectedReportId
      : (reports[0]?.id ?? null);

  const previewQuery = useQuery({
    queryKey: queryKeys.reportPreview(tenantId, effectiveReportId ?? ''),
    queryFn: ({ signal }) => reportsApi.preview(effectiveReportId!, signal),
    enabled: Boolean(effectiveReportId),
  });

  useEffect(() => {
    if (previewQuery.data) {
      setEditableSummary(previewQuery.data.aiSummaryText ?? '');
    }
  }, [previewQuery.data?.id, previewQuery.data?.aiSummaryText]);

  const downloadMutation = useMutation({
    mutationFn: (reportId: string) => reportsApi.download(reportId),
    onMutate: (reportId) => {
      setDownloadErrorByReportId((prev) => {
        const next = { ...prev };
        delete next[reportId];
        return next;
      });
    },
    onSuccess: (result, reportId) => {
      setDownloadErrorByReportId((prev) => {
        const next = { ...prev };
        delete next[reportId];
        return next;
      });
      window.open(result.url, '_blank', 'noopener,noreferrer');
      void queryClient.invalidateQueries({
        queryKey: ['reports', tenantId],
      });
    },
    onError: (error, reportId) => {
      setDownloadErrorByReportId((prev) => ({ ...prev, [reportId]: error }));
      requestAnimationFrame(() => {
        document
          .querySelector(`[data-testid="report-download-error-${reportId}"]`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    },
  });

  const generateMutation = useMutation({
    mutationFn: () => {
      if (!activeClientId) throw new Error('Selecione um estabelecimento');
      const id = sourceId.trim();
      if (!id) throw new Error('Informe o ID de origem do relatório');
      return reportsApi.generate({
        clientId: activeClientId,
        competence,
        type: generateType,
        title: `${typeLabel(generateType)} · ${competence}`,
        includeAiSummary,
        reconciliationId:
          generateType === 'APURACAO_ASSISTIDA_PDF' ? id : undefined,
        pricingSimulationId:
          generateType === 'PRECIFICACAO_2027_PDF' ||
          generateType === 'PRECIFICACAO_2027_ERP_CSV' ||
          generateType === 'PRECIFICACAO_2027_ERP_XLSX'
            ? id
            : undefined,
        simplesSimulationId:
          generateType === 'SIMPLES_VS_REGULAR_PDF' ? id : undefined,
      });
    },
    onSuccess: (result) => {
      setGenerateMessage(
        'Relatório enfileirado. Aguardando a geração.',
      );
      setSelectedReportId(result.reportId);
      void queryClient.invalidateQueries({
        queryKey: ['reports', tenantId],
      });
    },
  });

  // Erro de download fica junto do item (mobile); não sobe para o topo.
  const error =
    clientsQuery.error ??
    reportsQuery.error ??
    previewQuery.error ??
    generateMutation.error;

  const preview = previewQuery.data;

  function openAlertForReport(
    row: ReportListItem,
    channel: 'WHATSAPP' | 'EMAIL',
  ) {
    setSelectedReportId(row.id);
    const client = clients.find((c) => c.id === row.clientId);
    setAlertDefaults({
      clientId: row.clientId,
      channel,
      templateName: 'alerta_relatorio_pronto_v1',
      recipient:
        channel === 'EMAIL'
          ? (client?.contactEmail ?? '')
          : (client?.contactWhatsapp ?? ''),
      variables: {
        clienteNome: client?.razaoSocial,
        competencia: row.competence,
        resumo: editableSummary || row.title,
      },
    });
    setAlertOpen(true);
  }

  const previewPanel = preview ? (
    <div
      data-testid="report-preview"
      className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-surface2"
    >
      <header
        className="flex items-center gap-3 border-b border-border px-4 py-3"
        style={{ boxShadow: `inset 0 3px 0 ${preview.whiteLabel.primaryColorHex}` }}
      >
        {preview.whiteLabel.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview.whiteLabel.logoUrl}
            alt={`Logo ${preview.whiteLabel.tenantName}`}
            className="h-10 w-auto max-w-[140px] object-contain"
          />
        ) : (
          <div
            className="flex h-10 w-10 items-center justify-center rounded-md text-sm font-bold text-bg"
            style={{ backgroundColor: preview.whiteLabel.primaryColorHex }}
          >
            {preview.whiteLabel.tenantName.slice(0, 2).toUpperCase() || 'PF'}
          </div>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-text">
            {preview.whiteLabel.tenantName}
          </p>
          <p className="truncate text-xs text-text3">{preview.title}</p>
        </div>
      </header>

      <div className="space-y-4 overflow-y-auto px-4 py-4">
        <div className="grid grid-cols-1 gap-2 tablet:grid-cols-2">
          {(Array.isArray(preview.kpis) ? preview.kpis : []).map((kpi) => {
            const item = kpi as { label: string; value: string };
            return (
              <div
                key={`${item.label}-${item.value}`}
                className="rounded-md border border-border bg-surface3 px-3 py-2"
              >
                <p className="text-xs text-text3">
                  {reportKpiLabel(item.label)}
                </p>
                <p className="font-mono text-sm tabular-nums text-text">
                  {reportKpiValue(item.label, item.value)}
                </p>
              </div>
            );
          })}
        </div>

        <label className="block text-sm text-text2">
          Resumo executivo (editável na prévia)
          <textarea
            value={editableSummary}
            onChange={(event) => setEditableSummary(event.target.value)}
            rows={5}
            data-testid="report-summary-edit"
            className="mt-1 w-full rounded-md border border-border2 bg-surface3 px-3 py-2 text-sm text-text"
          />
        </label>

        {(() => {
          const lines = (Array.isArray(preview.bodyLines)
            ? preview.bodyLines
            : []
          )
            .map((line) => sanitizeReportPreviewLine(String(line)))
            .filter((line): line is string => Boolean(line));
          if (lines.length === 0) return null;
          return (
            <ul className="list-disc space-y-1 pl-5 text-sm text-text2">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          );
        })()}

        <p className="text-xs text-text3">
          Versão das regras:{' '}
          {preview.fiscalRuleLabel ?? 'Versão das regras fiscais'}
        </p>
        <details className="text-xs text-text3">
          <summary className="cursor-pointer select-none text-text2">
            Detalhe técnico da versão
          </summary>
          <p className="mt-1 break-all font-mono text-[11px] text-text3">
            {preview.fiscalRuleVersionId}
          </p>
        </details>
      </div>
    </div>
  ) : effectiveReportId ? (
    previewQuery.isLoading ? (
      <LoadingBlock label="Carregando prévia…" />
    ) : (
      <EmptyBlock
        title="Prévia indisponível"
        description="Selecione outro relatório ou aguarde a geração do PDF."
      />
    )
  ) : (
    <EmptyBlock
      title="Nenhum relatório selecionado"
      description="Gere um relatório abaixo ou exporte PDF nas telas de Apuração, Precificação ou Simples."
    />
  );

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      <header className="flex flex-col gap-3 laptop:flex-row laptop:items-end laptop:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-text">
            Central de Relatórios
          </h1>
          <p className="mt-1 text-sm text-text2">
            Prévia interativa, baixar e envio com confirmação humana.
          </p>
        </div>
        <CompetenceSelector value={competence} onChange={setCompetence} />
      </header>

      <ReadOnlyNotice visible={readOnly} />
      <AuthErrorBanner error={error} />
      {generateMessage ? (
        <p className="text-sm text-emerald" data-testid="relatorios-generate-ok">
          {generateMessage}
        </p>
      ) : null}

      <section className="grid grid-cols-1 gap-3 tablet:grid-cols-3">
        <label className="text-sm text-text2">
          Estabelecimento
          <select
            value={activeClientId}
            onChange={(event) => setClientId(event.target.value)}
            data-testid="relatorios-client"
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            {clients.map((client) => (
              <option key={client.id} value={client.id}>
                {formatCnpj(client.cnpj)} — {client.razaoSocial}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-text2">
          Filtrar por tipo
          <select
            value={typeFilter}
            onChange={(event) =>
              setTypeFilter(event.target.value as ReportTypeName | '')
            }
            data-testid="relatorios-type-filter"
            className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface2 px-3 text-sm text-text"
          >
            <option value="">Todos</option>
            {REPORT_TYPES.map((row) => (
              <option key={row.value} value={row.value}>
                {row.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <Button
            type="button"
            variant="secondary"
            className="desktop:hidden"
            data-testid="relatorios-open-preview"
            onClick={() => setPreviewOpenMobile(true)}
            disabled={!effectiveReportId}
          >
            Abrir prévia
          </Button>
        </div>
      </section>

      {!writeLocked ? (
        <section
          aria-label="Gerar relatório"
          className="space-y-3 rounded-lg border border-border bg-surface2 p-3"
          data-testid="relatorios-generate"
        >
          <h2 className="text-sm font-semibold text-text">Gerar relatório</h2>
          <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
            <label className="text-sm text-text2">
              Tipo
              <select
                value={generateType}
                onChange={(event) =>
                  setGenerateType(event.target.value as ReportTypeName)
                }
                data-testid="relatorios-generate-type"
                className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface3 px-3 text-sm text-text"
              >
                {REPORT_TYPES.map((row) => (
                  <option key={row.value} value={row.value}>
                    {row.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-text2">
              {sourceIdLabel(generateType)}
              <input
                type="text"
                value={sourceId}
                onChange={(event) => setSourceId(event.target.value)}
                placeholder="Cole o código do relatório de origem"
                data-testid="relatorios-source-id"
                className="mt-1 min-h-touch w-full rounded-md border border-border2 bg-surface3 px-3 font-mono text-sm text-text"
              />
              <span className="mt-1 block text-xs text-text3">
                {sourceIdHint(generateType)}
              </span>
            </label>
          </div>
          <label className="flex min-h-touch items-center gap-2 text-sm text-text2">
            <input
              type="checkbox"
              checked={includeAiSummary}
              onChange={(event) => setIncludeAiSummary(event.target.checked)}
              data-testid="relatorios-include-ai"
            />
            Incluir resumo executivo assistido por IA
          </label>
          <Button
            type="button"
            disabled={generateMutation.isPending || !activeClientId}
            data-testid="relatorios-generate-submit"
            onClick={() => generateMutation.mutate()}
          >
            {generateMutation.isPending ? 'Enfileirando…' : 'Gerar relatório'}
          </Button>
        </section>
      ) : (
        <p className="text-xs text-amber" data-testid="relatorios-generate-locked">
          Geração e envio de relatório bloqueados para visualizador ou sessão de
          impersonação.
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 desktop:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section aria-label="Histórico de versões" className="min-w-0 space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-text2">
            Histórico de versões
          </h2>
          {reportsQuery.isLoading ? (
            <LoadingBlock label="Carregando relatórios…" />
          ) : reports.length === 0 ? (
            <EmptyBlock
              title="Nenhum relatório nesta competência"
              description="Gere um relatório acima ou exporte nas telas de Apuração, Precificação ou Simples."
            />
          ) : (
            <ul className="space-y-2" data-testid="relatorios-history">
              {reports.map((row) => {
                const selected = row.id === effectiveReportId;
                const processing = isReportStillProcessing(row);
                const generationFailed = Boolean(row.generationError);
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedReportId(row.id);
                        setPreviewOpenMobile(true);
                      }}
                      className={[
                        'flex min-h-touch w-full flex-col items-start gap-1 rounded-md border px-3 py-3 text-left transition',
                        selected
                          ? 'border-indigo bg-[color:var(--indigo-soft)]'
                          : 'border-border bg-surface2 hover:bg-surface3',
                      ].join(' ')}
                    >
                      <span className="text-sm font-medium text-text">
                        {row.title}
                      </span>
                      <span
                        className={[
                          'text-xs',
                          generationFailed ? 'text-amber' : 'text-text2',
                        ].join(' ')}
                        data-testid={`report-delivery-label-${row.id}`}
                      >
                        {typeLabel(row.type)} · v{row.version} ·{' '}
                        {reportDeliveryStatusLabel(
                          row.deliveryStatus,
                          row.generationError,
                        )}
                        {processing ? '…' : ''}
                      </span>
                      <span className="text-xs tabular-nums text-text3">
                        {formatIsoDateTime(row.createdAt)} · gerado por{' '}
                        {reportAuthorLabel(row.generatedBy)}
                      </span>
                    </button>
                    <div className="mt-2 flex flex-wrap gap-2 px-1">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={
                          downloadMutation.isPending ||
                          processing ||
                          generationFailed
                        }
                        data-testid={`report-download-${row.id}`}
                        onClick={() => downloadMutation.mutate(row.id)}
                      >
                        Baixar
                      </Button>
                      {!writeLocked ? (
                        <>
                          <Button
                            type="button"
                            variant="secondary"
                            data-testid={`report-whatsapp-${row.id}`}
                            onClick={() => openAlertForReport(row, 'WHATSAPP')}
                          >
                            WhatsApp
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            data-testid={`report-email-${row.id}`}
                            onClick={() => openAlertForReport(row, 'EMAIL')}
                          >
                            E-mail
                          </Button>
                        </>
                      ) : null}
                    </div>
                    {downloadErrorByReportId[row.id] ? (
                      <div
                        className="mt-2 px-1"
                        data-testid={`report-download-error-${row.id}`}
                      >
                        <AuthErrorBanner
                          error={downloadErrorByReportId[row.id]}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <aside
          aria-label="Pré-visualização interativa"
          className="hidden min-w-0 desktop:block"
        >
          {previewPanel}
        </aside>
      </div>

      {previewOpenMobile ? (
        <div className="fixed inset-0 z-50 flex desktop:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/60"
            aria-label="Fechar prévia"
            onClick={() => setPreviewOpenMobile(false)}
          />
          <div className="relative z-10 ml-auto flex h-full w-full max-w-full flex-col bg-bg2 p-3 shadow-brand tablet:max-w-[420px]">
            <div className="mb-2 flex justify-end">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setPreviewOpenMobile(false)}
              >
                Fechar
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">{previewPanel}</div>
          </div>
        </div>
      ) : null}

      <AlertConfirmModal
        open={alertOpen}
        onClose={() => setAlertOpen(false)}
        tenantId={tenantId}
        defaults={alertDefaults}
        locked={writeLocked}
      />
    </div>
  );
}
