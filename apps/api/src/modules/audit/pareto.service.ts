import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CRC_DISCLAIMER,
  ErrorCodes,
  type ParetoFindingsQuery,
  type ParetoSummaryQuery,
  type Semaphore,
  type UpdateFindingStatusRequest,
} from '@saas-fiscal/shared';
import { Decimal } from 'decimal.js';
import type { Prisma } from '@saas-fiscal/database';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';

const ACTIVE_STATUSES: Array<'OPEN' | 'IN_REVIEW' | 'MANUAL_REVIEW'> = [
  'OPEN',
  'IN_REVIEW',
  'MANUAL_REVIEW',
];

const RISK_RED_THRESHOLD = new Decimal('1000.00');

@Injectable()
export class ParetoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientScope: ClientScopeGuard,
    private readonly auditLog: AuditLogService,
  ) {}

  async summary(user: TenantAuthContext, query: ParetoSummaryQuery) {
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

      const findings = await tx.fiscalFinding.findMany({
        where: {
          tenantId: user.tenantId,
          competence: query.competence,
          status: { in: ACTIVE_STATUSES },
          ...(clientFilter ? { clientId: clientFilter } : {}),
        },
        select: {
          clientId: true,
          severity: true,
          riskBrl: true,
          status: true,
        },
      });

      const invoicesAudited = await tx.invoice.count({
        where: {
          tenantId: user.tenantId,
          competence: query.competence,
          rtcLatencyMs: { not: null },
          ...(clientFilter ? { clientId: clientFilter } : {}),
        },
      });

      const byClient = new Map<
        string,
        {
          riskBrl: Decimal;
          openFindingsCount: number;
          hasCriticalOrHigh: boolean;
          hasMedium: boolean;
        }
      >();

      let criticalCount = 0;
      let totalRisk = new Decimal(0);

      for (const finding of findings) {
        const risk = new Decimal(finding.riskBrl.toString());
        totalRisk = totalRisk.plus(risk);
        if (
          finding.severity === 'CRITICAL' ||
          finding.severity === 'HIGH'
        ) {
          criticalCount += 1;
        }

        const bucket = byClient.get(finding.clientId) ?? {
          riskBrl: new Decimal(0),
          openFindingsCount: 0,
          hasCriticalOrHigh: false,
          hasMedium: false,
        };
        bucket.riskBrl = bucket.riskBrl.plus(risk);
        bucket.openFindingsCount += 1;
        if (
          finding.severity === 'CRITICAL' ||
          finding.severity === 'HIGH'
        ) {
          bucket.hasCriticalOrHigh = true;
        }
        if (finding.severity === 'MEDIUM') {
          bucket.hasMedium = true;
        }
        byClient.set(finding.clientId, bucket);
      }

      const clientIds = [...byClient.keys()];
      const clients = clientIds.length
        ? await tx.client.findMany({
            where: { tenantId: user.tenantId, id: { in: clientIds } },
            select: { id: true, cnpj: true, razaoSocial: true },
          })
        : [];
      const clientMap = new Map(clients.map((c) => [c.id, c]));

      const ranked = [...byClient.entries()]
        .map(([clientId, stats]) => ({
          clientId,
          cnpj: clientMap.get(clientId)?.cnpj ?? '',
          razaoSocial: clientMap.get(clientId)?.razaoSocial ?? '',
          riskBrl: stats.riskBrl,
          openFindingsCount: stats.openFindingsCount,
          hasCriticalOrHigh: stats.hasCriticalOrHigh,
          hasMedium: stats.hasMedium,
        }))
        .sort((a, b) => b.riskBrl.comparedTo(a.riskBrl));

      const greenFallbackClients =
        ranked.length === 0
          ? await tx.client.findMany({
              where: {
                tenantId: user.tenantId,
                active: true,
                ...(clientFilter ? { id: clientFilter } : {}),
              },
              select: { id: true, cnpj: true, razaoSocial: true },
              orderBy: { razaoSocial: 'asc' },
              take: query.clientId ? 1 : 50,
            })
          : [];

      const top80PercentClients = buildTop80PercentClients({
        ranked,
        totalRisk,
        greenFallbackClients,
      });

      return {
        competence: query.competence,
        totalRiskBrl: totalRisk.toFixed(2),
        totalInvoicesAudited: invoicesAudited,
        criticalCount,
        top80PercentClients,
        meta,
      };
    });
  }

  async listFindings(user: TenantAuthContext, query: ParetoFindingsQuery) {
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

      const where: Prisma.FiscalFindingWhereInput = {
        tenantId: user.tenantId,
        ...(query.competence ? { competence: query.competence } : {}),
        ...(clientFilter ? { clientId: clientFilter } : {}),
        ...(query.severity ? { severity: query.severity } : {}),
        status: query.status
          ? query.status
          : { in: ACTIVE_STATUSES },
      };

      const [total, rows] = await Promise.all([
        tx.fiscalFinding.count({ where }),
        tx.fiscalFinding.findMany({
          where,
          orderBy: [{ riskBrl: 'desc' }, { createdAt: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: {
            ruleVersion: {
              select: {
                id: true,
                cclasstribDate: true,
                siscomexNcmDate: true,
              },
            },
          },
        }),
      ]);

      return {
        data: rows.map((row) => ({
          id: row.id,
          clientId: row.clientId,
          invoiceId: row.invoiceId,
          invoiceItemId: row.invoiceItemId,
          competence: row.competence,
          code: row.code,
          severity: row.severity,
          status: row.status,
          riskBrl: row.riskBrl.toFixed(2),
          title: row.title,
          legalBasisRef: row.legalBasisRef,
          legalBasisText: row.legalBasisText,
          fiscalRuleVersionId: row.fiscalRuleVersionId,
          effectiveFrom: row.ruleVersion.cclasstribDate
            .toISOString()
            .slice(0, 10),
          effectiveTo: null as string | null,
          detailsJson: row.detailsJson,
          resolvedBy: row.resolvedBy,
          resolvedAt: row.resolvedAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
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

  async updateFindingStatus(
    user: TenantAuthContext,
    findingId: string,
    body: UpdateFindingStatusRequest,
    metaInfo: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    if (user.role === 'VIEWER') {
      throw ApiException.forbidden('VIEWER não pode alterar status de achados');
    }

    const finding = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.fiscalFinding.findFirst({
        where: { id: findingId, tenantId: user.tenantId },
      });
    });

    if (!finding) {
      throw new ApiException(
        ErrorCodes.FINDING_NOT_FOUND,
        'Achado fiscal não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }

    await this.assertClientScope(user, finding.clientId);

    const updated = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.fiscalFinding.update({
        where: { id: findingId },
        data: {
          status: body.status,
          resolvedBy:
            body.status === 'RESOLVED' || body.status === 'IGNORED'
              ? user.userId
              : null,
          resolvedAt:
            body.status === 'RESOLVED' || body.status === 'IGNORED'
              ? new Date()
              : null,
        },
      });
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'FINDING_STATUS_UPDATED',
      targetType: 'fiscal_finding',
      targetId: findingId,
      payloadJson: {
        from: finding.status,
        to: body.status,
        clientId: finding.clientId,
      },
      ipAddress: metaInfo.ipAddress,
      userAgent: metaInfo.userAgent,
    });

    return {
      id: updated.id,
      status: updated.status,
      resolvedBy: updated.resolvedBy,
      resolvedAt: updated.resolvedAt?.toISOString() ?? null,
    };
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
      cclasstribDate: active.cclasstribDate.toISOString().slice(0, 10),
      siscomexNcmDate: active.siscomexNcmDate.toISOString().slice(0, 10),
      disclaimer: CRC_DISCLAIMER,
    };
  }
}

export type RankedParetoClient = {
  clientId: string;
  cnpj: string;
  razaoSocial: string;
  riskBrl: Decimal;
  openFindingsCount: number;
  hasCriticalOrHigh: boolean;
  hasMedium: boolean;
};

export type ParetoSummaryClientRow = {
  clientId: string;
  cnpj: string;
  razaoSocial: string;
  riskBrl: string;
  cumulativeRiskPercent: number;
  semaphore: Semaphore;
  openFindingsCount: number;
};

/**
 * Fallback GREEN só quando não há achado ativo.
 * Achado CRITICAL com riskBrl 0.00 continua RED.
 */
export function buildTop80PercentClients(input: {
  ranked: RankedParetoClient[];
  totalRisk: Decimal;
  greenFallbackClients: Array<{ id: string; cnpj: string; razaoSocial: string }>;
}): ParetoSummaryClientRow[] {
  if (input.ranked.length === 0) {
    if (input.greenFallbackClients.length > 0) {
      return input.greenFallbackClients.map((scoped) => ({
        clientId: scoped.id,
        cnpj: scoped.cnpj,
        razaoSocial: scoped.razaoSocial,
        riskBrl: '0.00',
        cumulativeRiskPercent: 0,
        semaphore: 'GREEN',
        openFindingsCount: 0,
      }));
    }
    return [
      {
        clientId: '00000000-0000-4000-8000-000000000000',
        cnpj: '00000000000000',
        razaoSocial: 'Sem risco ativo na competência',
        riskBrl: '0.00',
        cumulativeRiskPercent: 0,
        semaphore: 'GREEN',
        openFindingsCount: 0,
      },
    ];
  }

  const rows: ParetoSummaryClientRow[] = [];
  let cumulative = new Decimal(0);
  for (const row of input.ranked) {
    cumulative = cumulative.plus(row.riskBrl);
    const cumulativeRiskPercent = input.totalRisk.isZero()
      ? 0
      : Number(
          cumulative.div(input.totalRisk).mul(100).toDecimalPlaces(2).toString(),
        );
    const inPareto80 = cumulativeRiskPercent <= 80 && row.riskBrl.gt(0);
    rows.push({
      clientId: row.clientId,
      cnpj: row.cnpj,
      razaoSocial: row.razaoSocial,
      riskBrl: row.riskBrl.toFixed(2),
      cumulativeRiskPercent,
      semaphore: computeSemaphore({
        hasCriticalOrHigh: row.hasCriticalOrHigh,
        hasMedium: row.hasMedium,
        sumRiskBrl: row.riskBrl,
        inPareto80WithRisk: inPareto80,
      }),
      openFindingsCount: row.openFindingsCount,
    });
    if (!input.totalRisk.isZero() && cumulativeRiskPercent >= 80) {
      break;
    }
  }
  return rows;
}

/**
 * Regra exata do Semáforo do estabelecimento (issue #20 / Analista Fiscal).
 */
export function computeSemaphore(input: {
  hasCriticalOrHigh: boolean;
  hasMedium: boolean;
  sumRiskBrl: Decimal;
  inPareto80WithRisk: boolean;
}): Semaphore {
  if (
    input.hasCriticalOrHigh ||
    input.sumRiskBrl.gte(RISK_RED_THRESHOLD) ||
    input.inPareto80WithRisk
  ) {
    return 'RED';
  }
  if (
    input.hasMedium ||
    (input.sumRiskBrl.gt(0) && input.sumRiskBrl.lt(RISK_RED_THRESHOLD))
  ) {
    return 'AMBER';
  }
  return 'GREEN';
}
