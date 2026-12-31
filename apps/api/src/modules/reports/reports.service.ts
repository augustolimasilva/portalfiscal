import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CRC_DISCLAIMER,
  ErrorCodes,
  type GenerateReportRequest,
  type ListReportsQuery,
  type ReportTypeName,
} from '@saas-fiscal/shared';
import type { Prisma } from '@saas-fiscal/database';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { RagPipelineService } from '../ai-copilot/rag/rag-pipeline.service';
import { StorageService } from '../ingestion/storage.service';
import {
  PRICING_EXPORT_COLUMNS,
  type PricingExportRow,
} from '../pricing/pricing-export';
import type { ReportPdfJobData } from './report-pdf.processor';
import { renderWhiteLabelPdf } from './white-label-pdf';

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientScope: ClientScopeGuard,
    private readonly storage: StorageService,
    private readonly auditLog: AuditLogService,
    private readonly rag: RagPipelineService,
    @InjectQueue('report-pdf') private readonly reportPdfQueue: Queue,
  ) {}

  async generate(
    user: TenantAuthContext,
    body: GenerateReportRequest,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.assertNotViewer(user);
    await this.assertClientScope(user, body.clientId);
    await this.requireClient(user.tenantId, body.clientId);
    const fiscalMeta = await this.requireFiscalMeta(user.tenantId);

    const built = await this.buildReportContent(
      user,
      body,
      fiscalMeta.fiscalRuleVersionId,
    );

    let aiSummaryText: string | null = null;
    if (body.includeAiSummary) {
      try {
        const summary = await this.rag.executiveSummary({
          tenantId: user.tenantId,
          clientId: body.clientId,
          userId: user.userId,
          aggregates: built.aggregates,
          piiContext: {},
        });
        aiSummaryText = [
          summary.data.headline,
          ...summary.data.paragraphs,
          ...(summary.data.keyHighlights ?? []),
        ].join('\n');
      } catch {
        // Falha da IA não impede a geração do relatório.
        aiSummaryText = null;
      }
    }

    const reportId = randomUUID();
    const outputFormat = resolveOutputFormat(body.type);
    const r2FileKey = `${user.tenantId}/${body.clientId}/${body.competence}/reports/${reportId}.${outputFormat === 'pdf' ? 'pdf' : outputFormat}`;

    const version = await this.nextVersion(
      user.tenantId,
      body.clientId,
      body.competence,
      body.type,
    );

    const report = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.report.create({
        data: {
          id: reportId,
          tenantId: user.tenantId,
          clientId: body.clientId,
          competence: body.competence,
          type: body.type,
          title: body.title ?? built.title,
          r2FileKey,
          aiSummaryText,
          fiscalRuleVersionId: fiscalMeta.fiscalRuleVersionId,
          generatedBy: user.userId,
          // QUEUED até o worker gerar o arquivo (O1).
          deliveryStatus: 'QUEUED',
          version,
          metadataJson: {
            kpis: built.kpis,
            bodyLines: built.bodyLines,
            notices: built.notices,
            footerExtra: built.footerExtra,
            aggregates: built.aggregates,
            source: built.source,
            outputFormat,
            singlePage: body.type === 'APURACAO_ASSISTIDA_PDF',
            exportRows: built.exportRows ?? [],
          } as Prisma.InputJsonValue,
        },
      });
    });

    const job = await this.reportPdfQueue.add(
      'render',
      { tenantId: user.tenantId, reportId: report.id } satisfies ReportPdfJobData,
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'REPORT_GENERATE_QUEUED',
      targetType: 'report',
      targetId: report.id,
      payloadJson: { type: body.type, jobId: String(job.id) },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return {
      accepted: true,
      reportId: report.id,
      jobId: String(job.id),
      meta: fiscalMeta,
    };
  }

  async list(user: TenantAuthContext, query: ListReportsQuery) {
    const clientFilter = await this.resolveClientFilter(user, query.clientId);
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const where: Prisma.ReportWhereInput = {
        tenantId: user.tenantId,
        ...(clientFilter ? { clientId: clientFilter } : {}),
        ...(query.competence ? { competence: query.competence } : {}),
        ...(query.type ? { type: query.type } : {}),
      };
      const [total, rows, fiscalMeta] = await Promise.all([
        tx.report.count({ where }),
        tx.report.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        this.requireFiscalMeta(user.tenantId),
      ]);
      return {
        data: rows.map((r) => ({
          id: r.id,
          clientId: r.clientId,
          competence: r.competence,
          type: r.type,
          title: r.title,
          version: r.version,
          deliveryStatus: r.deliveryStatus,
          fiscalRuleVersionId: r.fiscalRuleVersionId,
          generatedBy: r.generatedBy,
          createdAt: r.createdAt.toISOString(),
        })),
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
          ...fiscalMeta,
        },
      };
    });
  }

  async preview(user: TenantAuthContext, reportId: string) {
    const report = await this.loadScopedReport(user, reportId);
    const tenant = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.tenant.findUnique({
        where: { id: user.tenantId },
        select: { name: true, logoUrl: true, primaryColorHex: true },
      });
    });
    const metadata =
      report.metadataJson && typeof report.metadataJson === 'object'
        ? (report.metadataJson as Record<string, unknown>)
        : {};

    return {
      id: report.id,
      title: report.title,
      type: report.type,
      competence: report.competence,
      version: report.version,
      deliveryStatus: report.deliveryStatus,
      whiteLabel: {
        tenantName: tenant?.name ?? '',
        logoUrl: tenant?.logoUrl ?? null,
        primaryColorHex: tenant?.primaryColorHex ?? '#10B981',
      },
      kpis: metadata.kpis ?? [],
      bodyLines: metadata.bodyLines ?? [],
      notices: metadata.notices ?? [],
      aiSummaryText: report.aiSummaryText,
      fiscalRuleVersionId: report.fiscalRuleVersionId,
      meta: {
        fiscalRuleVersionId: report.fiscalRuleVersionId,
        disclaimer: CRC_DISCLAIMER,
      },
    };
  }

  async download(
    user: TenantAuthContext,
    reportId: string,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const report = await this.loadScopedReport(user, reportId);

    // QUEUED (ou geração falhou e o status ficou QUEUED) → não pronto.
    if (report.deliveryStatus === 'QUEUED') {
      throw new ApiException(
        ErrorCodes.REPORT_NOT_READY,
        'Relatório ainda não está pronto para download',
        HttpStatus.CONFLICT,
        { reportId: report.id, deliveryStatus: report.deliveryStatus },
      );
    }

    // r2_file_key é preenchido na criação; só a existência no storage prova o arquivo.
    const objectReady = await this.storage.objectExists(report.r2FileKey);
    if (!objectReady) {
      throw new ApiException(
        ErrorCodes.REPORT_NOT_READY,
        'Arquivo do relatório ainda não está disponível no storage',
        HttpStatus.CONFLICT,
        { reportId: report.id, r2FileKey: report.r2FileKey },
      );
    }

    const signed = await this.storage.getPresignedDownloadUrl(
      report.r2FileKey,
      300,
    );

    const isImpersonation = Boolean(user.impersonationId);
    const isViewer = user.role === 'VIEWER';
    // Só usuário do escritório (não VIEWER) promove GENERATED → DOWNLOADED.
    // VIEWER e impersonação entregam o arquivo sem alterar delivery_status.
    // SENT_* e DOWNLOADED permanecem (update condicional).
    if (!isImpersonation && !isViewer) {
      await this.prisma.withTenant(user.tenantId, async (tx) => {
        await tx.report.updateMany({
          where: {
            id: report.id,
            tenantId: user.tenantId,
            deliveryStatus: 'GENERATED',
          },
          data: { deliveryStatus: 'DOWNLOADED' },
        });
      });
    }

    await this.auditLog.append({
      actorType: isImpersonation ? 'PLATFORM_USER' : 'TENANT_USER',
      actorId: isImpersonation
        ? (user.platformUserId ?? user.userId)
        : user.userId,
      tenantId: user.tenantId,
      action: 'REPORT_DOWNLOADED',
      targetType: 'report',
      targetId: report.id,
      payloadJson: {
        r2FileKey: report.r2FileKey,
        ...(isImpersonation
          ? {
              impersonationId: user.impersonationId ?? null,
              impersonationMode: user.impersonationMode ?? null,
            }
          : {}),
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      usePlatformClient: isImpersonation,
    });

    return {
      reportId: report.id,
      url: signed.url,
      expiresInSeconds: signed.expiresInSeconds,
      meta: {
        fiscalRuleVersionId: report.fiscalRuleVersionId,
        disclaimer: CRC_DISCLAIMER,
      },
    };
  }

  /**
   * PDF síncrono a partir de simulação salva (enfileira job e/ou gera buffer).
   * Usado por pricing/simples export — números da simulação, sem recalcular.
   */
  async renderSimulationPdf(input: {
    tenantId: string;
    clientId: string;
    title: string;
    competence: string;
    fiscalRuleVersionId: string;
    kpis: Array<{ label: string; value: string }>;
    bodyLines: string[];
    notices?: string[];
    footerExtra?: string[];
    aiSummaryText?: string | null;
  }): Promise<Buffer> {
    const tenant = await this.prisma.withTenant(input.tenantId, async (tx) => {
      return tx.tenant.findUnique({
        where: { id: input.tenantId },
        select: { name: true, logoUrl: true, primaryColorHex: true },
      });
    });

    return renderWhiteLabelPdf({
      title: input.title,
      tenantName: tenant?.name ?? 'Escritório',
      logoUrl: tenant?.logoUrl ?? null,
      primaryColorHex: tenant?.primaryColorHex ?? '#10B981',
      fiscalRuleVersionId: input.fiscalRuleVersionId,
      competence: input.competence,
      kpis: input.kpis,
      bodyLines: input.bodyLines,
      notices: input.notices,
      footerExtra: input.footerExtra,
      aiSummaryText: input.aiSummaryText,
    });
  }

  private async buildReportContent(
    user: TenantAuthContext,
    body: GenerateReportRequest,
    fiscalRuleVersionId: string,
  ) {
    switch (body.type) {
      case 'APURACAO_ASSISTIDA_PDF':
        return this.buildApuracaoPdf(user, body, fiscalRuleVersionId);
      case 'PRECIFICACAO_2027_PDF':
      case 'PRECIFICACAO_2027_ERP_CSV':
      case 'PRECIFICACAO_2027_ERP_XLSX':
        return this.buildPricingPdf(user, body);
      case 'SIMPLES_VS_REGULAR_PDF':
        return this.buildSimplesPdf(user, body);
      default:
        throw ApiException.validation('Tipo de relatório não suportado');
    }
  }

  private async buildApuracaoPdf(
    user: TenantAuthContext,
    body: GenerateReportRequest,
    fiscalRuleVersionId: string,
  ) {
    if (!body.reconciliationId) {
      throw ApiException.validation(
        'reconciliationId é obrigatório para APURACAO_ASSISTIDA_PDF',
      );
    }
    const run = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.reconciliationRun.findFirst({
        where: {
          id: body.reconciliationId,
          tenantId: user.tenantId,
          clientId: body.clientId,
        },
      });
    });
    if (!run) {
      throw new ApiException(
        ErrorCodes.RECONCILIATION_NOT_FOUND,
        'Batimento não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }

    const summary =
      run.summaryJson && typeof run.summaryJson === 'object'
        ? (run.summaryJson as Record<string, unknown>)
        : {};

    return {
      title: 'PDF Executivo — Apuração Assistida CBS',
      kpis: [
        { label: 'Conciliadas', value: String(run.matchedCount) },
        { label: 'Divergentes', value: String(run.divergentCount) },
        {
          label: 'Ausentes no Sistema',
          value: String(run.missingInSystemCount),
        },
        { label: 'Risco total (R$)', value: run.totalRiskBrl.toFixed(2) },
      ],
      bodyLines: [
        `sourceKind: ${String(summary.sourceKind ?? '')}`,
        `fiscalRuleVersionId: ${String(summary.fiscalRuleVersionId ?? fiscalRuleVersionId)}`,
      ],
      notices: [
        'Aviso: o retorno oficial da Apuração Assistida CBS é incremental. Notas presentes no sistema e ausentes no arquivo são apenas informativas e não entram no risco.',
      ],
      footerExtra: [] as string[],
      aggregates: {
        competence: run.competence,
        matchedCount: run.matchedCount,
        divergentCount: run.divergentCount,
        missingInSystemCount: run.missingInSystemCount,
        totalRiskBrl: run.totalRiskBrl.toFixed(2),
      },
      source: { reconciliationId: run.id },
      exportRows: [] as PricingExportRow[],
    };
  }

  private async buildPricingPdf(
    user: TenantAuthContext,
    body: GenerateReportRequest,
  ) {
    if (!body.pricingSimulationId) {
      throw ApiException.validation(
        'pricingSimulationId é obrigatório para relatórios de precificação',
      );
    }
    const loaded = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const sim = await tx.pricingSimulation.findFirst({
        where: {
          id: body.pricingSimulationId,
          tenantId: user.tenantId,
          clientId: body.clientId,
        },
      });
      if (!sim) return null;
      const client = await tx.client.findFirst({
        where: { id: body.clientId, tenantId: user.tenantId },
        select: { cnpj: true },
      });
      return { sim, cnpj: client?.cnpj ?? '' };
    });
    if (!loaded) {
      throw new ApiException(
        ErrorCodes.PRICING_SIMULATION_NOT_FOUND,
        'Simulação de precificação não encontrada',
        HttpStatus.NOT_FOUND,
      );
    }
    const { sim, cnpj } = loaded;

    const result =
      sim.resultJson && typeof sim.resultJson === 'object'
        ? (sim.resultJson as Record<string, unknown>)
        : {};
    const items = Array.isArray(result.items)
      ? (result.items as Array<Record<string, unknown>>)
      : [];
    const first = items[0] ?? result;

    const pBase = String(first.pBase2027 ?? first.p_base_2027 ?? '');
    const cbs = String(first.cbs2027 ?? first.cbs_2027 ?? '');
    const ibs = String(first.ibs2027 ?? first.ibs_2027 ?? '');
    const pFinal = String(first.pFinal2027 ?? first.p_final_2027 ?? '');

    const exportRows: PricingExportRow[] = items.map((item) => {
      const line = item as Record<string, unknown>;
      const row = {
        cnpj,
        codigo_produto: String(line.codigoProduto ?? ''),
        descricao: String(line.descricao ?? ''),
        ncm: String(line.ncm ?? ''),
        cclasstrib: String(line.cClassTrib ?? ''),
        preco_atual_brl: String(line.pAtual ?? ''),
        tributos_atuais_por_dentro_pct: String(
          line.tributosAtuaisPorDentroPct ?? '',
        ),
        custo_liquido_brl: String(line.cLiqAtual ?? ''),
        despesa_fixa_brl: String(line.cf ?? ''),
        margem_alvo_brl: String(line.mAlvo ?? ''),
        preco_base_2027_brl: String(line.pBase2027 ?? ''),
        cbs_2027_brl: String(line.cbs2027 ?? ''),
        ibs_2027_brl: String(line.ibs2027 ?? ''),
        preco_final_2027_brl: String(line.pFinal2027 ?? ''),
        variacao_preco_pct: String(line.variacaoPrecoPct ?? ''),
        versao_regra_fiscal: sim.fiscalRuleVersionId,
        status_aprovacao_crc: 'PENDENTE',
      } satisfies PricingExportRow;
      // Garante todas as colunas conhecidas.
      for (const col of PRICING_EXPORT_COLUMNS) {
        if (!(col in row)) {
          (row as Record<string, string>)[col] = '';
        }
      }
      return row;
    });

    return {
      title: sim.title || 'Precificação 2027',
      kpis: [
        { label: 'P_base', value: pBase },
        { label: 'CBS', value: cbs },
        { label: 'IBS', value: ibs },
        { label: 'P_final', value: pFinal },
      ],
      bodyLines: items.slice(0, 30).map((item, idx) => {
        const line = item as Record<string, unknown>;
        return `${idx + 1}. P_base=${String(line.pBase2027 ?? '')} CBS=${String(line.cbs2027 ?? '')} IBS=${String(line.ibs2027 ?? '')} P_final=${String(line.pFinal2027 ?? '')}`;
      }),
      notices: [
        'Relatório consultivo: reproduz os números da simulação salva (sem recalcular).',
      ],
      footerExtra: [] as string[],
      aggregates: {
        competence: sim.competence,
        pBase2027: pBase,
        cbs2027: cbs,
        ibs2027: ibs,
        pFinal2027: pFinal,
      },
      source: { pricingSimulationId: sim.id },
      exportRows,
    };
  }

  private async buildSimplesPdf(
    user: TenantAuthContext,
    body: GenerateReportRequest,
  ) {
    if (!body.simplesSimulationId) {
      throw ApiException.validation(
        'simplesSimulationId é obrigatório para SIMPLES_VS_REGULAR_PDF',
      );
    }
    const sim = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.simplesSimulation.findFirst({
        where: {
          id: body.simplesSimulationId,
          tenantId: user.tenantId,
          clientId: body.clientId,
        },
      });
    });
    if (!sim) {
      throw new ApiException(
        ErrorCodes.SIMPLES_SIMULATION_NOT_FOUND,
        'Simulação Simples vs Regular não encontrada',
        HttpStatus.NOT_FOUND,
      );
    }

    return {
      title: 'Simples vs. Regime Regular',
      kpis: [
        {
          label: 'Motor Simples',
          value: sim.simplesEngineVersion,
        },
        {
          label: 'Motor Regular',
          value: sim.regularEngineVersion,
        },
      ],
      bodyLines: [
        'Premissas: informadas pelo contador (não calculadas pela plataforma).',
        `Recomendação (apoio): ${sim.recommendationSummary ?? '—'}`,
        '— Resultado Simples —',
        ...formatResultLines(sim.simplesResultJson),
        '— Resultado Regime Regular —',
        ...formatResultLines(sim.regularResultJson),
        '— Premissas —',
        ...formatResultLines(sim.premisesJson),
      ],
      notices: [
        'A recomendação é apoio à decisão do contador (CRC), não substitui análise técnica.',
      ],
      footerExtra: [] as string[],
      aggregates: {
        competence: body.competence,
        referenceYear: sim.referenceYear,
      },
      source: { simplesSimulationId: sim.id },
      exportRows: [] as PricingExportRow[],
    };
  }

  private async nextVersion(
    tenantId: string,
    clientId: string,
    competence: string,
    type: ReportTypeName,
  ): Promise<number> {
    const last = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.report.findFirst({
        where: { tenantId, clientId, competence, type },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
    });
    return (last?.version ?? 0) + 1;
  }

  private async loadScopedReport(user: TenantAuthContext, reportId: string) {
    const report = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.report.findFirst({
        where: { id: reportId, tenantId: user.tenantId },
      });
    });
    if (!report) {
      throw new ApiException(
        ErrorCodes.REPORT_NOT_FOUND,
        'Relatório não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    await this.assertClientScope(user, report.clientId);
    return report;
  }

  private assertNotViewer(user: TenantAuthContext): void {
    if (user.role === 'VIEWER') {
      throw ApiException.forbidden('VIEWER não pode gerar relatórios');
    }
  }

  private async assertClientScope(
    user: TenantAuthContext,
    clientId: string,
  ): Promise<void> {
    if (user.role !== 'FISCAL_ANALYST') return;
    const allowed = await this.clientScope.isAssigned(user, clientId);
    if (!allowed) {
      throw ApiException.forbidden(
        'Cliente fora da carteira atribuída ao analista',
        ErrorCodes.CLIENT_NOT_ASSIGNED,
      );
    }
  }

  private async resolveClientFilter(
    user: TenantAuthContext,
    clientId?: string,
  ): Promise<string | { in: string[] } | undefined> {
    if (clientId) {
      await this.assertClientScope(user, clientId);
      return clientId;
    }
    if (user.role !== 'FISCAL_ANALYST') return undefined;
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        select: { openQueueEnabled: true },
      });
      if (tenant?.openQueueEnabled) return undefined;
      const assignments = await tx.clientAssignment.findMany({
        where: { tenantId: user.tenantId, userId: user.userId },
        select: { clientId: true },
      });
      return { in: assignments.map((a) => a.clientId) };
    });
  }

  private async requireClient(tenantId: string, clientId: string) {
    const client = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.client.findFirst({
        where: { id: clientId, tenantId },
        select: { id: true },
      });
    });
    if (!client) {
      throw new ApiException(
        ErrorCodes.CLIENT_NOT_FOUND,
        'Cliente não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    return client;
  }

  private async requireFiscalMeta(tenantId: string) {
    const active = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.fiscalRuleVersion.findFirst({
        where: { isActive: true },
        orderBy: { deployedAt: 'desc' },
      });
    });
    if (!active) {
      throw new ApiException(
        ErrorCodes.INTERNAL_ERROR,
        'Nenhuma versão de regra fiscal ativa',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return {
      fiscalRuleVersionId: active.id,
      rtcRegularVersion: active.rtcRegularVersion,
      cclasstribDate: active.cclasstribDate.toISOString().slice(0, 10),
      siscomexNcmDate: active.siscomexNcmDate.toISOString().slice(0, 10),
      disclaimer: CRC_DISCLAIMER,
    };
  }
}

function resolveOutputFormat(
  type: ReportTypeName,
): 'pdf' | 'csv' | 'xlsx' {
  if (type === 'PRECIFICACAO_2027_ERP_CSV') return 'csv';
  if (type === 'PRECIFICACAO_2027_ERP_XLSX') return 'xlsx';
  return 'pdf';
}

/** Formata valores monetários/numéricos salvos — sem recalcular. */
function formatResultLines(value: unknown, prefix = ''): string[] {
  if (value == null) return [`${prefix || 'valor'}: —`];
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    const leafKey = prefix.includes('.')
      ? (prefix.split('.').pop() ?? prefix)
      : prefix.replace(/\[\d+\]/g, '');
    return [`${prefix || 'valor'}: ${formatScalar(value, leafKey)}`];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, idx) =>
      formatResultLines(item, prefix ? `${prefix}[${idx}]` : `[${idx}]`),
    );
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(
      ([key, nested]) =>
        formatResultLines(nested, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [`${prefix}: —`];
}

/**
 * Monetário (BRL) → 2 casas; alíquotas/percentuais → precisão original da simulação.
 * Exportado para testes (N2).
 */
export function formatScalar(
  value: string | number | boolean,
  fieldKey = '',
): string {
  if (typeof value === 'boolean') return value ? 'sim' : 'não';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    return isMonetaryFieldKey(fieldKey) ? value.toFixed(2) : stringifyNumber(value);
  }
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return value;
  if (isMonetaryFieldKey(fieldKey)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n.toFixed(2) : trimmed;
  }
  // Alíquota/percentual: preserva a string salva (ex.: 0.015, 0.088).
  return trimmed;
}

function stringifyNumber(value: number): string {
  // Evita notação científica e arredondamento indevido de alíquotas.
  return value.toLocaleString('en-US', {
    useGrouping: false,
    maximumFractionDigits: 20,
  });
}

function isMonetaryFieldKey(fieldKey: string): boolean {
  const key = fieldKey.toLowerCase();
  if (!key) return false;
  if (
    /(aliquota|rate|pct|percent|taxa)/.test(key) ||
    /^(p|t)[a-z0-9_]*$/.test(key) ||
    key.startsWith('pcbs') ||
    key.startsWith('pibs') ||
    key.startsWith('tcbs') ||
    key.startsWith('tibs')
  ) {
    return false;
  }
  return /(brl|valor|preco|preço|custo|margem|despesa|credito|crédito|debito|débito|risco|total|resultado|^das$|dasbrl)/.test(
    key,
  );
}
