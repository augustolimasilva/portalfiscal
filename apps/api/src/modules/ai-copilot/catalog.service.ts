import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ErrorCodes,
  type ApproveCatalogSuggestionRequest,
  type ClassifyCclasstribRequest,
  type ListCatalogQuery,
} from '@saas-fiscal/shared';
import type { Prisma } from '@saas-fiscal/database';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { normalizeText } from './cache-key';
import { RagPipelineService } from './rag/rag-pipeline.service';

export type AiClassifyJobData = {
  tenantId: string;
  userId: string;
  clientId: string;
  catalogIds: string[];
  competence?: string;
};

@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientScope: ClientScopeGuard,
    private readonly rag: RagPipelineService,
    private readonly auditLog: AuditLogService,
    @InjectQueue('ai-classify') private readonly classifyQueue: Queue,
  ) {}

  async list(user: TenantAuthContext, query: ListCatalogQuery) {
    if (query.clientId) {
      await this.assertClientScope(user, query.clientId);
    }
    const meta = await this.rag.requireFiscalMeta(user.tenantId);

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const clientFilter = await this.resolveClientFilter(
        tx,
        user,
        query.clientId,
      );
      const where: Prisma.ClientProductCatalogWhereInput = {
        tenantId: user.tenantId,
        ...(clientFilter ? { clientId: clientFilter } : {}),
        ...(query.ncm ? { ncm: query.ncm } : {}),
        ...(query.status ? { status: query.status } : {}),
      };
      const [total, rows] = await Promise.all([
        tx.clientProductCatalog.count({ where }),
        tx.clientProductCatalog.findMany({
          where,
          orderBy: [{ updatedAt: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      return {
        data: rows.map((row) => ({
          id: row.id,
          clientId: row.clientId,
          ncm: row.ncm,
          cfopDefault: row.cfopDefault,
          sampleDescription: row.sampleDescription,
          suggestedCst: row.suggestedCst,
          suggestedCclasstrib: row.suggestedCclasstrib,
          aiConfidence: row.aiConfidence,
          aiExplanation: row.aiExplanation,
          legalBasisRef: row.legalBasisRef,
          approvedCst: row.approvedCst,
          approvedCclasstrib: row.approvedCclasstrib,
          approvedBy: row.approvedBy,
          approvedAt: row.approvedAt?.toISOString() ?? null,
          status: row.status,
          fiscalRuleVersionId: row.fiscalRuleVersionId,
          occurrencesCount: row.occurrencesCount,
          totalVolumeBrl: row.totalVolumeBrl.toFixed(2),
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

  async classify(
    user: TenantAuthContext,
    body: ClassifyCclasstribRequest,
  ) {
    if (user.role === 'VIEWER') {
      throw ApiException.forbidden('VIEWER não pode classificar produtos');
    }
    await this.assertClientScope(user, body.clientId);

    if (body.batch) {
      const catalogIds = await this.resolveBatchCatalogIds(user, body);
      const job = await this.classifyQueue.add(
        'classify',
        {
          tenantId: user.tenantId,
          userId: user.userId,
          clientId: body.clientId,
          catalogIds,
          competence: body.competence,
        } satisfies AiClassifyJobData,
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 2_000 },
        },
      );
      const fiscal = await this.rag.requireFiscalMeta(user.tenantId);
      return {
        accepted: true,
        jobId: String(job.id),
        catalogCount: catalogIds.length,
        meta: fiscal,
      };
    }

    const item = await this.resolveUnitItem(user, body);
    return this.classifyAndPersist(user, item, body.competence);
  }

  async classifyAndPersist(
    user: Pick<TenantAuthContext, 'tenantId' | 'userId' | 'role'>,
    item: {
      id: string;
      clientId: string;
      ncm: string;
      cfop: string;
      xProd: string;
      cst: string | null;
      cClassTrib: string | null;
    },
    competence?: string,
  ) {
    const client = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.client.findFirst({
        where: { id: item.clientId, tenantId: user.tenantId },
      });
    });
    const result = await this.rag.classify({
      tenantId: user.tenantId,
      clientId: item.clientId,
      userId: user.userId,
      ncm: item.ncm,
      cfop: item.cfop,
      xProd: item.xProd,
      cst: item.cst,
      cClassTrib: item.cClassTrib,
      competence,
      piiContext: client
        ? {
            companyNames: [
              client.razaoSocial,
              client.nomeFantasia ?? '',
            ].filter((value) => value.length > 0),
            personNames: client.contactName ? [client.contactName] : [],
          }
        : undefined,
    });

    const persistSuggestion =
      result.status === 'AI_SUGGESTED' ? result.suggestion : null;

    const updated = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.clientProductCatalog.update({
        where: { id: item.id },
        data: {
          suggestedCst: persistSuggestion?.chosenCst ?? null,
          suggestedCclasstrib: persistSuggestion?.chosenCclasstrib ?? null,
          aiConfidence: persistSuggestion?.confidence ?? null,
          aiExplanation: persistSuggestion?.explanationPtBr ?? null,
          legalBasisRef: persistSuggestion?.legalBasisRef ?? null,
          status: result.status,
          fiscalRuleVersionId: result.meta.fiscalRuleVersionId,
          cfopDefault: item.cfop,
        },
      });
    });

    return {
      catalogId: updated.id,
      status: updated.status,
      suggestion: result.suggestion,
      cacheHit: result.cacheHit,
      credits: result.credits,
      llmCalls: result.llmCalls,
      candidates: result.candidates,
      meta: result.meta,
    };
  }

  async approve(
    user: TenantAuthContext,
    catalogId: string,
    body: ApproveCatalogSuggestionRequest,
    metaInfo: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    if (user.role === 'VIEWER') {
      throw ApiException.forbidden('VIEWER não pode aprovar classificação');
    }

    const catalog = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.clientProductCatalog.findFirst({
        where: { id: catalogId, tenantId: user.tenantId },
      });
    });
    if (!catalog) {
      throw new ApiException(
        ErrorCodes.CATALOG_NOT_FOUND,
        'Item de catálogo não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    await this.assertClientScope(user, catalog.clientId);

    const fiscal = await this.rag.requireFiscalMeta(user.tenantId);
    const closed = await this.rag.loadCandidates({
      tenantId: user.tenantId,
      fiscalRuleVersionId: fiscal.fiscalRuleVersionId,
      ncm: catalog.ncm,
    });
    const pairOk = closed.candidates.some(
      (candidate) =>
        candidate.cst === body.approvedCst &&
        candidate.cclasstrib === body.approvedCclasstrib,
    );
    if (!pairOk && closed.candidates.length > 0) {
      throw ApiException.validation(
        'Par CST/cClassTrib aprovado não existe no conjunto oficial vigente',
      );
    }

    const updated = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.clientProductCatalog.update({
        where: { id: catalogId },
        data: {
          approvedCst: body.approvedCst,
          approvedCclasstrib: body.approvedCclasstrib,
          approvedBy: user.userId,
          approvedAt: new Date(),
          status: 'APPROVED',
          fiscalRuleVersionId: fiscal.fiscalRuleVersionId,
        },
      });
    });

    await this.auditLog.append({
      actorType: 'TENANT_USER',
      actorId: user.userId,
      tenantId: user.tenantId,
      action: 'CCLASSTRIB_APPROVED',
      targetType: 'client_product_catalog',
      targetId: catalogId,
      payloadJson: {
        approvedCst: body.approvedCst,
        approvedCclasstrib: body.approvedCclasstrib,
        comment: body.comment ?? null,
        clientId: catalog.clientId,
      },
      ipAddress: metaInfo.ipAddress,
      userAgent: metaInfo.userAgent,
    });

    return {
      id: updated.id,
      status: updated.status,
      approvedCst: updated.approvedCst,
      approvedCclasstrib: updated.approvedCclasstrib,
      approvedBy: updated.approvedBy,
      approvedAt: updated.approvedAt?.toISOString() ?? null,
      meta: fiscal,
    };
  }

  private async resolveUnitItem(
    user: TenantAuthContext,
    body: ClassifyCclasstribRequest,
  ) {
    if (body.catalogId) {
      const catalog = await this.prisma.withTenant(user.tenantId, async (tx) => {
        return tx.clientProductCatalog.findFirst({
          where: {
            id: body.catalogId,
            tenantId: user.tenantId,
            clientId: body.clientId,
          },
        });
      });
      if (!catalog) {
        throw new ApiException(
          ErrorCodes.CATALOG_NOT_FOUND,
          'Item de catálogo não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }
      return {
        id: catalog.id,
        clientId: catalog.clientId,
        ncm: catalog.ncm,
        cfop: body.cfop ?? catalog.cfopDefault ?? '5102',
        xProd: catalog.sampleDescription,
        cst: body.cst ?? catalog.suggestedCst,
        cClassTrib: body.cClassTrib ?? catalog.suggestedCclasstrib,
      };
    }

    const ncm = body.ncm ?? '';
    const cfop = body.cfop ?? '5102';
    const xProd = body.xProd ?? '';
    const normalizedDescription = normalizeText(xProd).slice(0, 200) || xProd;
    const upserted = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.clientProductCatalog.upsert({
        where: {
          tenantId_clientId_ncm_normalizedDescription: {
            tenantId: user.tenantId,
            clientId: body.clientId,
            ncm,
            normalizedDescription,
          },
        },
        create: {
          tenantId: user.tenantId,
          clientId: body.clientId,
          ncm,
          cfopDefault: cfop,
          normalizedDescription,
          sampleDescription: xProd.slice(0, 200),
          status: 'PENDING_AI',
        },
        update: {
          sampleDescription: xProd.slice(0, 200),
          cfopDefault: cfop,
        },
      });
    });
    return {
      id: upserted.id,
      clientId: upserted.clientId,
      ncm,
      cfop,
      xProd,
      cst: body.cst ?? null,
      cClassTrib: body.cClassTrib ?? null,
    };
  }

  private async resolveBatchCatalogIds(
    user: TenantAuthContext,
    body: ClassifyCclasstribRequest,
  ): Promise<string[]> {
    if (body.catalogIds && body.catalogIds.length > 0) {
      return body.catalogIds;
    }
    const rows = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.clientProductCatalog.findMany({
        where: {
          tenantId: user.tenantId,
          clientId: body.clientId,
          status: { in: ['PENDING_AI', 'MANUAL_REVIEW'] },
        },
        select: { id: true },
        take: 500,
      });
    });
    return rows.map((row) => row.id);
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
}
