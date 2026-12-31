import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import type { Queue } from 'bullmq';
import { access } from 'node:fs/promises';
import path from 'node:path';

import type { PlatformAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import type { XmlIngestJobData } from '../ingestion/ingestion.service';
import { StorageService } from '../ingestion/storage.service';
import {
  BATCH_STUCK_THRESHOLD_MS,
  evaluateBatchReprocessEligibility,
  resolveIngestSourceFromArchiveKey,
} from './admin-batch-reprocess';

@Injectable()
export class AdminBatchesService {
  constructor(
    private readonly platformPrisma: PlatformPrismaService,
    private readonly storage: StorageService,
    @InjectQueue('xml-ingest') private readonly ingestQueue: Queue,
  ) {}

  async reprocess(user: PlatformAuthContext, batchId: string) {
    const batch = await this.platformPrisma.xmlBatch.findUnique({
      where: { id: batchId },
      select: {
        id: true,
        tenantId: true,
        clientId: true,
        status: true,
        competence: true,
        source: true,
        r2ArchiveKey: true,
        updatedAt: true,
        reprocessCount: true,
      },
    });

    if (!batch) {
      throw new ApiException(
        ErrorCodes.BATCH_NOT_FOUND,
        'Lote não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }

    const eligibility = evaluateBatchReprocessEligibility({
      status: batch.status,
      updatedAt: batch.updatedAt,
      r2ArchiveKey: batch.r2ArchiveKey,
    });
    if (!eligibility.ok) {
      throw new ApiException(
        ErrorCodes.BATCH_NOT_REPROCESSABLE,
        eligibility.reason === 'NO_ARCHIVE'
          ? 'Lote sem arquivo no storage'
          : 'Lote não elegível para reprocessamento',
        HttpStatus.CONFLICT,
        { status: batch.status, reason: eligibility.reason },
      );
    }

    const archiveKey = batch.r2ArchiveKey!;
    const exists = await this.archiveExists(archiveKey);
    if (!exists) {
      throw new ApiException(
        ErrorCodes.BATCH_NOT_REPROCESSABLE,
        'Arquivo do lote ausente no storage',
        HttpStatus.CONFLICT,
        { reason: 'ARCHIVE_MISSING' },
      );
    }

    if (!batch.clientId) {
      throw new ApiException(
        ErrorCodes.BATCH_NOT_REPROCESSABLE,
        'Lote sem estabelecimento associado',
        HttpStatus.CONFLICT,
      );
    }

    // Claim atômico via Prisma (Date JS / UTC) — não usar NOW() nem comparar
    // TIMESTAMP sem TZ com timestamptz da sessão (America/Recife deslocava 30min→3h30).
    const stuckCutoff = new Date(Date.now() - BATCH_STUCK_THRESHOLD_MS);
    const claimed = await this.platformPrisma.$transaction(async (tx) => {
      const updateResult = await tx.xmlBatch.updateMany({
        where: {
          id: batchId,
          OR: [
            { status: { in: ['FAILED', 'PARTIAL_ERROR'] } },
            {
              AND: [
                { status: { in: ['QUEUED', 'PROCESSING'] } },
                { updatedAt: { lt: stuckCutoff } },
              ],
            },
          ],
        },
        data: {
          status: 'QUEUED',
          finishedAt: null,
          errorSummary: null,
          reprocessCount: { increment: 1 },
        },
      });
      if (updateResult.count === 0) return null;
      return tx.xmlBatch.findUnique({
        where: { id: batchId },
        select: {
          id: true,
          tenantId: true,
          clientId: true,
          reprocessCount: true,
          r2ArchiveKey: true,
          competence: true,
        },
      });
    });

    if (!claimed?.clientId || !claimed.r2ArchiveKey) {
      throw new ApiException(
        ErrorCodes.BATCH_NOT_REPROCESSABLE,
        'Lote não elegível para reprocessamento (concorrência ou status)',
        HttpStatus.CONFLICT,
      );
    }

    const ingestSource = resolveIngestSourceFromArchiveKey(claimed.r2ArchiveKey);
    const container = ingestSource === 'UPLOAD_XML' ? 'XML' : 'ZIP';
    const jobId = `reprocess-${claimed.id}-${claimed.reprocessCount}`;
    const jobData: XmlIngestJobData = {
      tenantId: claimed.tenantId,
      batchId: claimed.id,
      clientId: claimed.clientId,
      competence: claimed.competence,
      archiveKey: claimed.r2ArchiveKey,
      // Formato #53: cotas/extração usam `container`; `source`/`origin` só legado/log.
      container,
      origin: batch.source,
      source: ingestSource,
      reprocessCount: claimed.reprocessCount,
      // Arquivos já contados na criação do lote — reusa `quotaReserved` da base (R3-B1).
      quotaReserved: true,
    };

    try {
      const existing = await this.ingestQueue.getJob(jobId);
      if (existing) {
        const state = await existing.getState();
        if (state === 'completed' || state === 'failed') {
          await existing.remove();
        }
      }
    } catch {
      // ignore — jobId novo ou fila limpa
    }

    await this.ingestQueue.add('ingest', jobData, {
      jobId,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });

    await this.platformPrisma.auditLog.create({
      data: {
        actorType: 'PLATFORM_USER',
        actorId: user.userId,
        tenantId: claimed.tenantId,
        action: 'BATCH_REPROCESSED',
        targetType: 'xml_batch',
        targetId: claimed.id,
        payloadJson: {
          previousStatus: batch.status,
          reprocessCount: claimed.reprocessCount,
          source: batch.source,
        },
      },
    });

    return {
      batchId: claimed.id,
      status: 'QUEUED' as const,
      reprocessCount: claimed.reprocessCount,
      source: batch.source,
    };
  }

  private async archiveExists(key: string): Promise<boolean> {
    try {
      if (this.storage.getMode() === 'local') {
        const root =
          process.env.LOCAL_STORAGE_ROOT ?? '/tmp/saas-fiscal-storage';
        const bucket = process.env.S3_BUCKET_XMLS ?? 'fiscal-xmls';
        const full = path.join(root, bucket, key);
        await access(full);
        return true;
      }
      await this.storage.getObject(key);
      return true;
    } catch {
      return false;
    }
  }
}
