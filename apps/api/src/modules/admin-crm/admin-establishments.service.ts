import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@saas-fiscal/database';
import {
  currentMonthWindowUtc,
  ErrorCodes,
  type AdminEstablishmentErrorsQuery,
  type AdminEstablishmentsProcessingQuery,
} from '@saas-fiscal/shared';

import { ApiException } from '../../common/errors/api.exception';
import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';

const ERROR_MESSAGE_MAX = 2000;

@Injectable()
export class AdminEstablishmentsService {
  constructor(private readonly platformPrisma: PlatformPrismaService) {}

  async listProcessing(query: AdminEstablishmentsProcessingQuery) {
    const now = new Date();
    const { startUtc, endUtc } = currentMonthWindowUtc(now);

    const clientWhere: Prisma.ClientWhereInput = {
      ...(query.tenantId ? { tenantId: query.tenantId } : {}),
      ...(query.search
        ? {
            OR: [
              { razaoSocial: { contains: query.search, mode: 'insensitive' } },
              { cnpj: { contains: query.search } },
              {
                tenant: {
                  name: { contains: query.search, mode: 'insensitive' },
                },
              },
            ],
          }
        : {}),
    };

    // Pré-filtro por source/status do último lote via SQL bruto para precisão.
    const clients = await this.platformPrisma.client.findMany({
      where: clientWhere,
      orderBy: [{ tenantId: 'asc' }, { razaoSocial: 'asc' }],
      include: {
        tenant: { select: { id: true, name: true } },
      },
    });

    const items = await Promise.all(
      clients.map(async (client) => {
        const lastBatch = await this.platformPrisma.xmlBatch.findFirst({
          where: { clientId: client.id },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            status: true,
            source: true,
            createdAt: true,
            finishedAt: true,
            startedAt: true,
          },
        });

        if (query.source && lastBatch?.source !== query.source) {
          return null;
        }
        if (query.status && lastBatch?.status !== query.status) {
          return null;
        }
        // Sem lote: filtro source/status elimina
        if ((query.source || query.status) && !lastBatch) {
          return null;
        }

        const [xmlsAgg, latencyAgg, aiCreditsAgg, batchErrors, captureErrors] =
          await Promise.all([
            this.platformPrisma.xmlBatch.aggregate({
              where: {
                clientId: client.id,
                createdAt: { gte: startUtc, lt: endUtc },
              },
              _sum: { totalFiles: true },
            }),
            this.platformPrisma.xmlBatch.aggregate({
              where: {
                clientId: client.id,
                createdAt: { gte: startUtc, lt: endUtc },
                avgRtcLatencyMs: { not: null },
              },
              _avg: { avgRtcLatencyMs: true },
            }),
            this.platformPrisma.aiUsageLog.aggregate({
              where: {
                clientId: client.id,
                createdAt: { gte: startUtc, lt: endUtc },
              },
              _sum: { credits: true },
            }),
            this.platformPrisma.xmlBatch.count({
              where: {
                clientId: client.id,
                createdAt: { gte: startUtc, lt: endUtc },
                status: { in: ['FAILED', 'PARTIAL_ERROR'] },
              },
            }),
            this.platformPrisma.captureJob.count({
              where: {
                clientId: client.id,
                createdAt: { gte: startUtc, lt: endUtc },
                status: 'FAILED',
              },
            }),
          ]);

        const avg =
          latencyAgg._avg.avgRtcLatencyMs == null
            ? null
            : Math.round(latencyAgg._avg.avgRtcLatencyMs);

        return {
          clientId: client.id,
          tenantId: client.tenantId,
          tenantName: client.tenant.name,
          cnpj: client.cnpj,
          razaoSocial: client.razaoSocial,
          establishmentType: client.establishmentType,
          captureSource: lastBatch?.source ?? null,
          xmlsProcessedMonth: xmlsAgg._sum.totalFiles ?? 0,
          lastBatchId: lastBatch?.id ?? null,
          lastBatchStatus: lastBatch?.status ?? null,
          lastBatchAt:
            lastBatch?.finishedAt?.toISOString() ??
            lastBatch?.startedAt?.toISOString() ??
            lastBatch?.createdAt.toISOString() ??
            null,
          avgRtcLatencyMs: avg,
          aiCreditsMonth: aiCreditsAgg._sum.credits ?? 0,
          queueErrorsCount: batchErrors + captureErrors,
        };
      }),
    );

    const filtered = items.filter((item): item is NonNullable<typeof item> =>
      Boolean(item),
    );
    const total = filtered.length;
    const start = (query.page - 1) * query.pageSize;
    const data = filtered.slice(start, start + query.pageSize);

    return {
      data,
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }

  async listErrors(clientId: string, query: AdminEstablishmentErrorsQuery) {
    const client = await this.platformPrisma.client.findUnique({
      where: { id: clientId },
      select: { id: true, tenantId: true },
    });
    if (!client) {
      throw new ApiException(
        ErrorCodes.CLIENT_NOT_FOUND,
        'Estabelecimento não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }

    const now = new Date();
    const { startUtc, endUtc } = currentMonthWindowUtc(now);
    const monthFilter =
      query.scope === 'month'
        ? { createdAt: { gte: startUtc, lt: endUtc } }
        : {};

    const [batches, captures] = await Promise.all([
      this.platformPrisma.xmlBatch.findMany({
        where: {
          clientId,
          status: { in: ['FAILED', 'PARTIAL_ERROR'] },
          ...monthFilter,
        },
        select: {
          id: true,
          status: true,
          source: true,
          errorSummary: true,
          totalFiles: true,
          failedFiles: true,
          createdAt: true,
          finishedAt: true,
        },
      }),
      this.platformPrisma.captureJob.findMany({
        where: {
          clientId,
          status: 'FAILED',
          ...monthFilter,
        },
        select: {
          id: true,
          status: true,
          errorMessage: true,
          createdAt: true,
          finishedAt: true,
          credential: { select: { provider: true } },
        },
      }),
    ]);

    const merged = [
      ...batches.map((b) => ({
        kind: 'BATCH' as const,
        id: b.id,
        status: b.status,
        source: b.source,
        errorMessage: truncate(b.errorSummary),
        totalFiles: b.totalFiles,
        failedFiles: b.failedFiles,
        createdAt: b.createdAt.toISOString(),
        finishedAt: b.finishedAt?.toISOString() ?? null,
        sortAt: b.createdAt.getTime(),
      })),
      ...captures.map((c) => ({
        kind: 'CAPTURE_JOB' as const,
        id: c.id,
        status: c.status,
        source: c.credential.provider as string | null,
        errorMessage: truncate(c.errorMessage),
        createdAt: c.createdAt.toISOString(),
        finishedAt: c.finishedAt?.toISOString() ?? null,
        sortAt: c.createdAt.getTime(),
      })),
    ].sort((a, b) => b.sortAt - a.sortAt);

    const total = merged.length;
    const start = (query.page - 1) * query.pageSize;
    const pageRows = merged.slice(start, start + query.pageSize);

    return {
      data: pageRows.map(({ sortAt: _sortAt, ...row }) => row),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }
}

function truncate(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= ERROR_MESSAGE_MAX) return value;
  return value.slice(0, ERROR_MESSAGE_MAX);
}
