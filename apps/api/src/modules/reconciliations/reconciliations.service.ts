import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CRC_DISCLAIMER,
  ErrorCodes,
  type CreateCbsReconciliationRequest,
  type ListReconciliationsQuery,
} from '@saas-fiscal/shared';
import type { Prisma } from '@saas-fiscal/database';
import { randomUUID } from 'node:crypto';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { StorageService } from '../ingestion/storage.service';
import {
  convertPaToCompetence,
  crossCbsApuracao,
  extractItemsFromZodPayload,
  normalizeNi,
} from './cbs-reconciliation.engine';

@Injectable()
export class ReconciliationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientScope: ClientScopeGuard,
    private readonly storage: StorageService,
    private readonly auditLog: AuditLogService,
  ) {}

  async createCbs(
    user: TenantAuthContext,
    body: CreateCbsReconciliationRequest,
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    this.assertNotViewer(user);
    await this.assertClientScope(user, body.clientId);

    const client = await this.requireClient(user.tenantId, body.clientId);
    const clientCnpj = client.cnpj.replace(/\D/g, '');
    const ni = normalizeNi(body.payload.ni);
    if (ni !== clientCnpj.slice(0, 8)) {
      throw new ApiException(
        ErrorCodes.RECONCILIATION_NI_MISMATCH,
        'ni do retorno oficial não corresponde ao prefixo de 8 dígitos do CNPJ do cliente',
        HttpStatus.BAD_REQUEST,
        { ni, expectedPrefix: clientCnpj.slice(0, 8) },
      );
    }

    let competenceFromPa: string;
    try {
      competenceFromPa = convertPaToCompetence(body.payload.pa);
    } catch {
      throw new ApiException(
        ErrorCodes.RECONCILIATION_INVALID_PAYLOAD,
        'pa inválido; esperado MM/AAAA',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (competenceFromPa !== body.competence) {
      throw new ApiException(
        ErrorCodes.RECONCILIATION_COMPETENCE_MISMATCH,
        'pa do retorno oficial não corresponde à competência informada',
        HttpStatus.BAD_REQUEST,
        { pa: body.payload.pa, competence: body.competence, competenceFromPa },
      );
    }

    const fiscalMeta = await this.requireFiscalMeta(user.tenantId);
    const { sourceKind, items } = extractItemsFromZodPayload(body.payload);

    const invoices = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.invoice.findMany({
        where: { tenantId: user.tenantId, clientId: body.clientId },
        select: {
          accessKey44: true,
          declaredCbsBrl: true,
          competence: true,
        },
      });
    });

    const summary = crossCbsApuracao({
      sourceKind,
      clientCnpj,
      competence: body.competence,
      fiscalRuleVersionId: fiscalMeta.fiscalRuleVersionId,
      apuracaoItems: items,
      invoices: invoices.map((inv) => ({
        accessKey44: inv.accessKey44,
        declaredCbsBrl: inv.declaredCbsBrl.toFixed(2),
        competence: inv.competence,
      })),
    });

    const r2Key = `${user.tenantId}/${body.clientId}/${body.competence}/reconciliations/${randomUUID()}.json`;
    await this.storage.putObject(
      r2Key,
      Buffer.from(JSON.stringify(body.payload), 'utf8'),
      'application/json',
    );

    const run = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.reconciliationRun.create({
        data: {
          tenantId: user.tenantId,
          clientId: body.clientId,
          competence: body.competence,
          r2SourceJsonKey: r2Key,
          matchedCount: summary.matchedCount,
          divergentCount: summary.divergentCount,
          missingInSystemCount: summary.missingInSystemCount,
          totalRiskBrl: summary.totalRiskBrl,
          summaryJson: summary as unknown as Prisma.InputJsonValue,
          createdBy: user.userId,
        },
      });
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'RECONCILIATION_CBS_CREATED',
      targetType: 'reconciliation_run',
      targetId: run.id,
      payloadJson: {
        clientId: body.clientId,
        competence: body.competence,
        sourceKind,
        matchedCount: summary.matchedCount,
        divergentCount: summary.divergentCount,
        missingInSystemCount: summary.missingInSystemCount,
        totalRiskBrl: summary.totalRiskBrl,
      },
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
    });

    return {
      id: run.id,
      clientId: run.clientId,
      competence: run.competence,
      matchedCount: run.matchedCount,
      divergentCount: run.divergentCount,
      missingInSystemCount: run.missingInSystemCount,
      totalRiskBrl: run.totalRiskBrl.toFixed(2),
      summary,
      createdAt: run.createdAt.toISOString(),
      meta: fiscalMeta,
    };
  }

  async list(user: TenantAuthContext, query: ListReconciliationsQuery) {
    const clientFilter = await this.resolveClientFilter(user, query.clientId);

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const where: Prisma.ReconciliationRunWhereInput = {
        tenantId: user.tenantId,
        ...(clientFilter ? { clientId: clientFilter } : {}),
        ...(query.competence ? { competence: query.competence } : {}),
      };

      const [total, rows, fiscalMeta] = await Promise.all([
        tx.reconciliationRun.count({ where }),
        tx.reconciliationRun.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: {
            client: { select: { cnpj: true, razaoSocial: true } },
          },
        }),
        this.requireFiscalMeta(user.tenantId),
      ]);

      return {
        data: rows.map((row) => ({
          id: row.id,
          clientId: row.clientId,
          cnpj: row.client.cnpj,
          razaoSocial: row.client.razaoSocial,
          competence: row.competence,
          matchedCount: row.matchedCount,
          divergentCount: row.divergentCount,
          missingInSystemCount: row.missingInSystemCount,
          totalRiskBrl: row.totalRiskBrl.toFixed(2),
          createdAt: row.createdAt.toISOString(),
          createdBy: row.createdBy,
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

  private assertNotViewer(user: TenantAuthContext): void {
    if (user.role === 'VIEWER') {
      throw ApiException.forbidden('VIEWER não pode executar apuração assistida');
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
        select: { id: true, cnpj: true, razaoSocial: true },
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
