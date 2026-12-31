import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  CRC_DISCLAIMER,
  ErrorCodes,
  type PricingSimulateRequest,
  type PricingSimulationsQuery,
} from '@saas-fiscal/shared';
import type { Prisma } from '@saas-fiscal/database';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FiscalEngineService } from '../fiscal-engine/fiscal-engine.service';
import {
  resolveCbsIbsRates,
  simulatePricing2027,
  type PricingCalcResult,
} from './pricing-calculator';
import { renderWhiteLabelPdf } from '../reports/white-label-pdf';
import {
  toCsv,
  toXlsx,
  type PricingExportRow,
} from './pricing-export';

type StoredItemResult = PricingCalcResult & {
  codigoProduto: string;
  descricao: string;
  ncm: string;
  cClassTrib: string;
  pAtual: string;
};

@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clientScope: ClientScopeGuard,
    private readonly engine: FiscalEngineService,
  ) {}

  async simulate(user: TenantAuthContext, body: PricingSimulateRequest) {
    if (user.role === 'VIEWER') {
      throw ApiException.forbidden('VIEWER não pode executar simulações');
    }
    await this.assertClientScope(user, body.clientId);
    await this.requireClient(user.tenantId, body.clientId);

    const meta = await this.requireFiscalMeta(user.tenantId);
    const itemResults: StoredItemResult[] = [];
    const fixedCosts: Array<{ cf: string; cfPct?: string }> = [];

    for (const item of body.items) {
      const rates = await this.resolveItemRates(body, item);
      let calc: PricingCalcResult;
      try {
        calc = simulatePricing2027({
          pAtual: item.pAtual,
          tPc: item.tPc,
          tIcms: item.tIcms,
          cCompraBruto: item.cCompraBruto,
          credAtualPct: item.credAtualPct,
          cf: item.cf,
          cfPct: item.cfPct,
          mAlvo: item.mAlvo,
          tIcms2027: item.tIcms2027,
          tCbs2027: rates.tCbs.toString(),
          tIbs2027: rates.tIbs.toString(),
          cLiq2027: item.cLiq2027,
          scenario: body.scenario,
        });
      } catch (error) {
        throw new ApiException(
          ErrorCodes.PRICING_INVALID_INPUT,
          error instanceof Error ? error.message : 'Entrada de precificação inválida',
          HttpStatus.BAD_REQUEST,
        );
      }

      itemResults.push({
        ...calc,
        codigoProduto: item.codigoProduto ?? '',
        descricao: item.descricao ?? '',
        ncm: item.ncm ?? '',
        cClassTrib: item.cClassTrib ?? '',
        pAtual: item.pAtual,
      });
      fixedCosts.push({
        cf: item.cf ?? calc.cf,
        ...(item.cfPct ? { cfPct: item.cfPct } : {}),
      });
    }

    const created = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.pricingSimulation.create({
        data: {
          tenantId: user.tenantId,
          clientId: body.clientId,
          competence: body.competence,
          title: body.title ?? `Precificação 2027 ${body.competence}`,
          inputsJson: {
            scenario: body.scenario,
            rateProfile: body.rateProfile,
            items: body.items,
          } as Prisma.InputJsonValue,
          fixedCostsJson: {
            header: body.fixedCosts ?? null,
            items: fixedCosts,
          } as Prisma.InputJsonValue,
          resultJson: {
            scenario: body.scenario,
            items: itemResults,
          } as Prisma.InputJsonValue,
          fiscalRuleVersionId: meta.fiscalRuleVersionId,
          createdBy: user.userId,
        },
      });
    });

    return {
      id: created.id,
      clientId: created.clientId,
      competence: created.competence,
      title: created.title,
      scenario: body.scenario,
      items: itemResults,
      createdAt: created.createdAt.toISOString(),
      meta,
    };
  }

  async list(user: TenantAuthContext, query: PricingSimulationsQuery) {
    if (query.clientId) {
      await this.assertClientScope(user, query.clientId);
    }
    const meta = await this.requireFiscalMeta(user.tenantId);

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const clientFilter = await this.resolveClientFilter(
        tx,
        user,
        query.clientId,
      );
      const where: Prisma.PricingSimulationWhereInput = {
        tenantId: user.tenantId,
        ...(clientFilter ? { clientId: clientFilter } : {}),
        ...(query.competence ? { competence: query.competence } : {}),
      };

      const [total, rows] = await Promise.all([
        tx.pricingSimulation.count({ where }),
        tx.pricingSimulation.findMany({
          where,
          orderBy: { createdAt: query.sortOrder },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);

      return {
        data: rows.map((row) => ({
          id: row.id,
          clientId: row.clientId,
          competence: row.competence,
          title: row.title,
          fiscalRuleVersionId: row.fiscalRuleVersionId,
          createdAt: row.createdAt.toISOString(),
          resultJson: row.resultJson,
        })),
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
          ...meta,
        },
      };
    });
  }

  async exportSimulation(
    user: TenantAuthContext,
    simulationId: string,
    format: 'csv' | 'xlsx' | 'pdf',
  ) {
    if (format !== 'csv' && format !== 'xlsx' && format !== 'pdf') {
      throw new ApiException(
        ErrorCodes.PRICING_EXPORT_FORMAT_INVALID,
        'Formato de exportação deve ser csv, xlsx ou pdf',
        HttpStatus.BAD_REQUEST,
      );
    }

    const loaded = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const simulation = await tx.pricingSimulation.findFirst({
        where: { id: simulationId, tenantId: user.tenantId },
      });
      if (!simulation) {
        throw new ApiException(
          ErrorCodes.PRICING_SIMULATION_NOT_FOUND,
          'Simulação de precificação não encontrada',
          HttpStatus.NOT_FOUND,
        );
      }
      const client = await tx.client.findFirst({
        where: { id: simulation.clientId, tenantId: user.tenantId },
        select: { cnpj: true },
      });
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        select: { name: true, logoUrl: true, primaryColorHex: true },
      });
      return { simulation, cnpj: client?.cnpj ?? '', tenant };
    });

    await this.assertClientScope(user, loaded.simulation.clientId);
    const meta = await this.requireFiscalMeta(user.tenantId);

    if (format === 'pdf') {
      const payload = loaded.simulation.resultJson as {
        items?: StoredItemResult[];
      };
      const items = Array.isArray(payload.items) ? payload.items : [];
      const first = items[0];
      const pdf = await renderWhiteLabelPdf({
        title: loaded.simulation.title || 'Precificação 2027',
        tenantName: loaded.tenant?.name ?? 'Escritório',
        logoUrl: loaded.tenant?.logoUrl ?? null,
        primaryColorHex: loaded.tenant?.primaryColorHex ?? '#10B981',
        fiscalRuleVersionId: loaded.simulation.fiscalRuleVersionId,
        competence: loaded.simulation.competence,
        kpis: [
          { label: 'Preço base', value: first?.pBase2027 ?? '' },
          { label: 'CBS', value: first?.cbs2027 ?? '' },
          { label: 'IBS', value: first?.ibs2027 ?? '' },
          { label: 'Preço final', value: first?.pFinal2027 ?? '' },
        ],
        bodyLines: items.map(
          (item, idx) =>
            `${idx + 1}. ${item.descricao} | Preço base=${item.pBase2027} CBS=${item.cbs2027} IBS=${item.ibs2027} Preço final=${item.pFinal2027}`,
        ),
        notices: [
          'PDF consultivo: reproduz os números da simulação salva (sem recalcular).',
        ],
      });
      return {
        filename: `precificacao-2027-${simulationId}.pdf`,
        contentType: 'application/pdf',
        body: pdf,
        meta,
      };
    }

    const rows = this.buildExportRows(
      loaded.cnpj,
      loaded.simulation.resultJson,
      loaded.simulation.fiscalRuleVersionId,
    );

    if (format === 'csv') {
      return {
        filename: `precificacao-2027-${simulationId}.csv`,
        contentType: 'text/csv; charset=utf-8',
        body: Buffer.from(toCsv(rows), 'utf8'),
        meta,
      };
    }

    return {
      filename: `precificacao-2027-${simulationId}.xlsx`,
      contentType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: await toXlsx(rows),
      meta,
    };
  }

  private buildExportRows(
    cnpj: string,
    resultJson: Prisma.JsonValue,
    fiscalRuleVersionId: string,
  ): PricingExportRow[] {
    const payload = resultJson as { items?: StoredItemResult[] };
    const items = Array.isArray(payload.items) ? payload.items : [];
    return items.map((item) => ({
      cnpj,
      codigo_produto: item.codigoProduto ?? '',
      descricao: item.descricao ?? '',
      ncm: item.ncm ?? '',
      cclasstrib: item.cClassTrib ?? '',
      preco_atual_brl: item.pAtual ?? '',
      tributos_atuais_por_dentro_pct: item.tributosAtuaisPorDentroPct ?? '',
      custo_liquido_brl: item.cLiqAtual ?? '',
      despesa_fixa_brl: item.cf ?? '',
      margem_alvo_brl: item.mAlvo ?? '',
      preco_base_2027_brl: item.pBase2027 ?? '',
      cbs_2027_brl: item.cbs2027 ?? '',
      ibs_2027_brl: item.ibs2027 ?? '',
      preco_final_2027_brl: item.pFinal2027 ?? '',
      variacao_preco_pct: item.variacaoPrecoPct ?? '',
      versao_regra_fiscal: fiscalRuleVersionId,
      status_aprovacao_crc: 'PENDENTE',
    }));
  }

  private async resolveItemRates(
    body: PricingSimulateRequest,
    item: PricingSimulateRequest['items'][number],
  ) {
    const profile = item.rateProfile ?? body.rateProfile ?? 'STANDARD';
    if (item.tCbs2027 != null && item.tIbs2027 != null) {
      return resolveCbsIbsRates({
        rateProfile: 'CUSTOM',
        tCbs2027: item.tCbs2027,
        tIbs2027: item.tIbs2027,
      });
    }
    if (body.tCbs2027 != null && body.tIbs2027 != null && profile === 'CUSTOM') {
      return resolveCbsIbsRates({
        rateProfile: 'CUSTOM',
        tCbs2027: body.tCbs2027,
        tIbs2027: body.tIbs2027,
      });
    }

    let engineCbs: string | undefined;
    let engineIbs: string | undefined;
    try {
      const recalc = await this.engine.calculateRegimeGeral(
        [
          {
            ncm: item.ncm ?? '22030000',
            cfop: item.cfop ?? '5102',
            cst: item.cst ?? '000',
            cClassTrib: item.cClassTrib ?? '000001',
            baseCalculoBrl: '100.00',
            hasIbscbsGroup: true,
          },
        ],
        { referenceYear: 2027 },
      );
      engineCbs = recalc.items[0]?.calcCbsRate;
      engineIbs = recalc.items[0]?.calcIbsRate;
    } catch (error) {
      this.logger.warn({
        msg: 'fallback de alíquotas RTC na precificação 2027',
        ncm: item.ncm ?? null,
        cfop: item.cfop ?? null,
        error: error instanceof Error ? error.message : 'erro desconhecido',
      });
      engineCbs = undefined;
      engineIbs = undefined;
    }

    return resolveCbsIbsRates({
      rateProfile: profile,
      tCbs2027: item.tCbs2027 ?? body.tCbs2027,
      tIbs2027: item.tIbs2027 ?? body.tIbs2027,
      engineCbs,
      engineIbs,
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
        'Estabelecimento não encontrado',
        HttpStatus.NOT_FOUND,
      );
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
    tx: Prisma.TransactionClient,
    user: TenantAuthContext,
    clientId?: string,
  ): Promise<string | { in: string[] } | undefined> {
    if (clientId) return clientId;
    if (user.role !== 'FISCAL_ANALYST') return undefined;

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
        'Nenhuma versão fiscal ativa disponível',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return {
      fiscalRuleVersionId: active.id,
      rtcRegularVersion: active.rtcRegularVersion,
      disclaimer: CRC_DISCLAIMER,
    };
  }
}
