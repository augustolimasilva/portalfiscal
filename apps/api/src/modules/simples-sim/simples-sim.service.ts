import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CRC_DISCLAIMER,
  ErrorCodes,
  type SimplesCompareRequest,
} from '@saas-fiscal/shared';
import type { Prisma } from '@saas-fiscal/database';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FiscalEngineService } from '../fiscal-engine/fiscal-engine.service';
import { renderWhiteLabelPdf } from '../reports/white-label-pdf';
import { compareSimplesVsRegular } from './simples-calculator';

@Injectable()
export class SimplesSimService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientScope: ClientScopeGuard,
    private readonly engine: FiscalEngineService,
  ) {}

  async compare(user: TenantAuthContext, body: SimplesCompareRequest) {
    if (user.role === 'VIEWER') {
      throw ApiException.forbidden('VIEWER não pode executar simulações');
    }
    await this.assertClientScope(user, body.clientId);
    await this.requireClient(user.tenantId, body.clientId);

    const meta = await this.requireFiscalMeta(user.tenantId);
    const premises = body.premises;

    let simplesEngine;
    let regular;
    let simplesVersion;
    let regularVersion;
    try {
      [simplesEngine, regular, simplesVersion, regularVersion] =
        await Promise.all([
          this.engine.calculateSimplesNacional({
            faturamentoBrl: premises.faturamentoBrl,
            comprasComCreditoBrl: premises.comprasComCreditoBrl,
            outrosCustosBrl: premises.outrosCustosBrl,
            aliquotaEfetivaDas: premises.aliquotaEfetivaDas,
            pCbsSn: premises.pCbsSn,
            pIbsSn: premises.pIbsSn,
            percentualClientesB2b: premises.percentualClientesB2b,
            referenceYear: body.referenceYear,
          }),
          this.engine.calculateRegimeGeral(
            [
              {
                ncm: '22030000',
                cfop: '5102',
                cst: '000',
                cClassTrib: '000001',
                baseCalculoBrl: premises.faturamentoBrl,
                hasIbscbsGroup: true,
              },
              {
                ncm: '22030000',
                cfop: '1102',
                cst: '000',
                cClassTrib: '000001',
                baseCalculoBrl: premises.comprasComCreditoBrl,
                hasIbscbsGroup: true,
              },
            ],
            { referenceYear: body.referenceYear },
          ),
          this.engine.getSimplesVersion(),
          this.engine.getVersion(),
        ]);
    } catch (error) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(
        ErrorCodes.RTC_ENGINE_UNAVAILABLE,
        'Falha ao consultar os sidecars RTC',
        HttpStatus.BAD_GATEWAY,
      );
    }

    const debit = regular.items[0];
    const credit = regular.items[1];
    const compared = compareSimplesVsRegular(premises, {
      simples: {
        resultadoBrl: simplesEngine.resultadoBrl,
        dasBrl: simplesEngine.dasBrl,
        cbsSnBrl: simplesEngine.cbsSnBrl,
        ibsSnBrl: simplesEngine.ibsSnBrl,
        creditoB2bBrl: simplesEngine.creditoB2bBrl,
        custoB2bBrl: simplesEngine.custoB2bBrl,
      },
      regularDebitCbs: debit?.calcCbsBrl,
      regularDebitIbs: debit?.calcIbsBrl,
      regularCreditCbs: credit?.calcCbsBrl,
      regularCreditIbs: credit?.calcIbsBrl,
      tCbsRegular: debit?.calcCbsRate,
      tIbsRegular: debit?.calcIbsRate,
    });

    const created = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.simplesSimulation.create({
        data: {
          tenantId: user.tenantId,
          clientId: body.clientId,
          referenceYear: body.referenceYear,
          premisesJson: compared.premises as Prisma.InputJsonValue,
          simplesResultJson: compared.simples as Prisma.InputJsonValue,
          regularResultJson: compared.regular as Prisma.InputJsonValue,
          fiscalRuleVersionId: meta.fiscalRuleVersionId,
          simplesEngineVersion: simplesVersion.versaoApp,
          regularEngineVersion: regularVersion.versaoApp,
          createdBy: user.userId,
        },
      });
    });

    return {
      id: created.id,
      clientId: created.clientId,
      referenceYear: created.referenceYear,
      premises: compared.premises,
      simples: compared.simples,
      regular: compared.regular,
      versions: {
        fiscalRuleVersionId: meta.fiscalRuleVersionId,
        simplesEngineVersion: simplesVersion.versaoApp,
        regularEngineVersion: regularVersion.versaoApp,
      },
      createdAt: created.createdAt.toISOString(),
      meta: {
        ...meta,
        simplesEngineVersion: simplesVersion.versaoApp,
        regularEngineVersion: regularVersion.versaoApp,
        engineMode: this.engine.getMode(),
      },
    };
  }

  async exportPdf(user: TenantAuthContext, simulationId: string) {
    const loaded = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const simulation = await tx.simplesSimulation.findFirst({
        where: { id: simulationId, tenantId: user.tenantId },
      });
      if (!simulation) {
        throw new ApiException(
          ErrorCodes.SIMPLES_SIMULATION_NOT_FOUND,
          'Simulação Simples vs Regular não encontrada',
          HttpStatus.NOT_FOUND,
        );
      }
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        select: { name: true, logoUrl: true, primaryColorHex: true },
      });
      return { simulation, tenant };
    });

    await this.assertClientScope(user, loaded.simulation.clientId);
    const meta = await this.requireFiscalMeta(user.tenantId);
    const sim = loaded.simulation;

    const pdf = await renderWhiteLabelPdf({
      title: 'Simples vs. Regime Regular',
      tenantName: loaded.tenant?.name ?? 'Escritório',
      logoUrl: loaded.tenant?.logoUrl ?? null,
      primaryColorHex: loaded.tenant?.primaryColorHex ?? '#10B981',
      fiscalRuleVersionId: sim.fiscalRuleVersionId,
      competence: String(sim.referenceYear),
      kpis: [
        { label: 'Motor Simples', value: sim.simplesEngineVersion },
        { label: 'Motor Regular', value: sim.regularEngineVersion },
      ],
      bodyLines: [
        'Premissas: informadas pelo contador (não calculadas pela plataforma).',
        `Recomendação (apoio): ${sim.recommendationSummary ?? '—'}`,
        '— Resultado Simples —',
        ...formatSavedResultLines(sim.simplesResultJson),
        '— Resultado Regime Regular —',
        ...formatSavedResultLines(sim.regularResultJson),
        '— Premissas —',
        ...formatSavedResultLines(sim.premisesJson),
      ],
      notices: [
        'A recomendação é apoio à decisão do contador (CRC), não substitui análise técnica.',
      ],
      footerExtra: [],
    });

    return {
      filename: `simples-vs-regular-${simulationId}.pdf`,
      contentType: 'application/pdf',
      body: pdf,
      meta,
    };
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
      rtcSimplesVersion: active.rtcSimplesVersion,
      disclaimer: CRC_DISCLAIMER,
    };
  }
}

function formatSavedResultLines(value: unknown, prefix = ''): string[] {
  if (value == null) return [`${prefix || 'valor'}: —`];
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    const leafKey = prefix.includes('.')
      ? (prefix.split('.').pop() ?? prefix)
      : prefix.replace(/\[\d+\]/g, '');
    return [`${prefix || 'valor'}: ${formatSavedScalar(value, leafKey)}`];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, idx) =>
      formatSavedResultLines(item, prefix ? `${prefix}[${idx}]` : `[${idx}]`),
    );
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(
      ([key, nested]) =>
        formatSavedResultLines(nested, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [`${prefix}: —`];
}

/** Monetário → 2 casas; alíquotas/percentuais → precisão salva (N2). */
export function formatSavedScalar(
  value: string | number | boolean,
  fieldKey = '',
): string {
  if (typeof value === 'boolean') return value ? 'sim' : 'não';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    return isMonetaryKey(fieldKey)
      ? value.toFixed(2)
      : value.toLocaleString('en-US', {
          useGrouping: false,
          maximumFractionDigits: 20,
        });
  }
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return value;
  if (isMonetaryKey(fieldKey)) {
    const n = Number(trimmed);
    return Number.isFinite(n) ? n.toFixed(2) : trimmed;
  }
  return trimmed;
}

function isMonetaryKey(fieldKey: string): boolean {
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
