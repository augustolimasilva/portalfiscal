import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes, type ListBatchesQuery } from '@saas-fiscal/shared';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QuotaService } from '../billing/quota.service';
import { StorageService } from './storage.service';
import type { XmlIngestJobData } from './xml-ingest.payload';
import {
  MAX_SINGLE_XML_BYTES,
  MAX_XMLS_PER_BATCH,
} from './zip-extractor';

export type { XmlIngestJobData } from './xml-ingest.payload';

export type RtcAuditJobData = {
  tenantId: string;
  batchId: string;
  clientId: string;
  invoiceId: string;
  competence: string;
  taxRegime: string;
  /**
   * true quando o lote veio de reprocessamento do backoffice (#70).
   * Espelha a rota admin (sem TenantAccessGuard) — rtc-audit não revalida status.
   */
  adminReprocess?: boolean;
};

@Injectable()
export class IngestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly clientScope: ClientScopeGuard,
    private readonly quotas: QuotaService,
    @InjectQueue('xml-ingest') private readonly ingestQueue: Queue,
  ) {}

  async upload(input: {
    user: TenantAuthContext;
    clientId: string;
    competence: string;
    fileName: string;
    buffer: Buffer;
    mimeType?: string;
  }) {
    const { user, clientId, competence, fileName, buffer } = input;

    if (user.role === 'VIEWER') {
      throw ApiException.forbidden('VIEWER não pode enviar lotes');
    }

    if (user.role === 'FISCAL_ANALYST') {
      const allowed = await this.clientScope.isAssigned(user, clientId);
      if (!allowed) {
        throw ApiException.forbidden(
          'Cliente fora da carteira atribuída ao analista',
          ErrorCodes.CLIENT_NOT_ASSIGNED,
        );
      }
    }

    if (buffer.byteLength === 0) {
      throw ApiException.validation('Arquivo vazio');
    }
    if (buffer.byteLength > 200 * 1024 * 1024) {
      throw new ApiException(
        ErrorCodes.BATCH_TOO_LARGE,
        'Arquivo excede o limite de upload',
        HttpStatus.BAD_REQUEST,
      );
    }

    const safeName = sanitizeUploadFileName(fileName);
    const lower = safeName.toLowerCase();
    const isZip = lower.endsWith('.zip');
    const isXml = lower.endsWith('.xml');
    if (!isZip && !isXml) {
      throw ApiException.validation('Apenas arquivos .xml ou .zip são aceitos');
    }
    if (isXml && buffer.byteLength > MAX_SINGLE_XML_BYTES) {
      throw new ApiException(
        ErrorCodes.BATCH_TOO_LARGE,
        'XML individual excede o limite',
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.prisma.withTenant(user.tenantId, async (tx) => {
      const client = await tx.client.findFirst({
        where: { id: clientId, tenantId: user.tenantId },
        select: { id: true },
      });
      if (!client) {
        throw new ApiException(
          ErrorCodes.CLIENT_NOT_FOUND,
          'Cliente não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }
    });

    const source = isZip ? 'UPLOAD_ZIP' : 'UPLOAD_XML';
    const container = isZip ? 'ZIP' : 'XML';
    const batchId = randomUUID();
    const ext = isZip ? '.zip' : '.xml';
    const archiveKey = `${user.tenantId}/${clientId}/${competence}/${batchId}/archive${ext}`;

    await this.storage.putObject(
      archiveKey,
      buffer,
      isZip ? 'application/zip' : 'application/xml',
    );

    const batch = await this.prisma.withTenant(user.tenantId, async (tx) => {
      if (isXml) {
        // Reserva atômica na mesma transação que cria o lote (CA-69.38).
        await this.quotas.reserveXmlQuota(tx, user.tenantId, 1);
      } else {
        // ZIP: pré-checagem sem reserva; worker reserva após extração.
        await this.quotas.assertXmlQuotaAvailable(tx, user.tenantId);
      }
      return tx.xmlBatch.create({
        data: {
          id: batchId,
          tenantId: user.tenantId,
          clientId,
          source,
          status: 'QUEUED',
          competence,
          totalFiles: isXml ? 1 : 0, // ZIP: preenchido pelo worker após extração
          processedFiles: 0,
          failedFiles: 0,
          r2ArchiveKey: archiveKey,
          uploadedBy: user.userId,
        },
      });
    });

    await this.ingestQueue.add(
      'ingest',
      {
        tenantId: user.tenantId,
        batchId: batch.id,
        clientId,
        competence,
        archiveKey,
        container,
        origin: source,
      } satisfies XmlIngestJobData,
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );

    return {
      batchId: batch.id,
      status: 'QUEUED' as const,
      clientId,
      competence,
      eventsUrl: `/api/batches/${batch.id}/events`,
    };
  }

  async list(user: TenantAuthContext, query: ListBatchesQuery) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const where: {
        tenantId: string;
        clientId?: string | { in: string[] };
        competence?: string;
        status?: ListBatchesQuery['status'];
      } = { tenantId: user.tenantId };

      if (query.clientId) {
        if (user.role === 'FISCAL_ANALYST') {
          const allowed = await this.clientScope.isAssigned(user, query.clientId);
          if (!allowed) {
            throw ApiException.forbidden(
              'Cliente fora da carteira atribuída ao analista',
              ErrorCodes.CLIENT_NOT_ASSIGNED,
            );
          }
        }
        where.clientId = query.clientId;
      } else if (user.role === 'FISCAL_ANALYST') {
        const tenant = await tx.tenant.findUnique({
          where: { id: user.tenantId },
          select: { openQueueEnabled: true },
        });
        if (!tenant?.openQueueEnabled) {
          const assignments = await tx.clientAssignment.findMany({
            where: { tenantId: user.tenantId, userId: user.userId },
            select: { clientId: true },
          });
          where.clientId = { in: assignments.map((a) => a.clientId) };
        }
      }

      if (query.competence) where.competence = query.competence;
      if (query.status) where.status = query.status;

      const [total, rows] = await Promise.all([
        tx.xmlBatch.count({ where }),
        tx.xmlBatch.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);

      return {
        data: rows.map(serializeBatch),
        meta: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        },
      };
    });
  }

  async getOne(user: TenantAuthContext, batchId: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const batch = await tx.xmlBatch.findFirst({
        where: { id: batchId, tenantId: user.tenantId },
      });
      if (!batch) {
        throw new ApiException(
          ErrorCodes.BATCH_NOT_FOUND,
          'Lote não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }
      if (batch.clientId && user.role === 'FISCAL_ANALYST') {
        const allowed = await this.clientScope.isAssigned(user, batch.clientId);
        if (!allowed) {
          throw ApiException.forbidden(
            'Cliente fora da carteira atribuída ao analista',
            ErrorCodes.CLIENT_NOT_ASSIGNED,
          );
        }
      }
      return serializeBatch(batch);
    });
  }

  async assertBatchAccess(
    user: TenantAuthContext,
    batchId: string,
  ): Promise<{ clientId: string | null }> {
    const batch = await this.getOne(user, batchId);
    return { clientId: batch.clientId };
  }
}

function serializeBatch(batch: {
  id: string;
  clientId: string | null;
  source: string;
  status: string;
  competence: string;
  totalFiles: number;
  processedFiles: number;
  failedFiles: number;
  avgRtcLatencyMs: number | null;
  errorSummary: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}) {
  const percent =
    batch.totalFiles > 0
      ? Math.min(
          100,
          Math.round((batch.processedFiles / batch.totalFiles) * 100),
        )
      : 0;
  return {
    id: batch.id,
    clientId: batch.clientId,
    source: batch.source,
    status: batch.status,
    competence: batch.competence,
    totalFiles: batch.totalFiles,
    processedFiles: batch.processedFiles,
    failedFiles: batch.failedFiles,
    percent,
    avgRtcLatencyMs: batch.avgRtcLatencyMs,
    errorSummary: batch.errorSummary,
    startedAt: batch.startedAt?.toISOString() ?? null,
    finishedAt: batch.finishedAt?.toISOString() ?? null,
    createdAt: batch.createdAt.toISOString(),
  };
}

export { MAX_XMLS_PER_BATCH };

export function sanitizeUploadFileName(original: string): string {
  const base = path.basename(original.replace(/\\/g, '/'));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'upload.bin';
  }
  return cleaned.slice(0, 180);
}
