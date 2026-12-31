import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import AdmZip from 'adm-zip';
import { randomUUID } from 'node:crypto';
import { ErrorCodes } from '@saas-fiscal/shared';

import {
  resolveTenantAccess,
  type TenantStatusName,
} from '../../common/access/tenant-access.policy';
import { ApiException } from '../../common/errors/api.exception';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QuotaService } from '../billing/quota.service';
import { CaptureAdapterRegistry } from '../ingestion/adapters/capture-adapter.registry';
import type { CaptureProvider } from '../ingestion/adapters/xml-capture.adapter';
import type { XmlIngestJobData } from '../ingestion/ingestion.service';
import { StorageService } from '../ingestion/storage.service';

export type CaptureSyncJobData = {
  tenantId: string;
  captureJobId: string;
  credentialId: string;
  clientId: string | null;
};

@Processor('capture-sync', {
  concurrency: 3,
  lockDuration: 180_000,
})
export class CaptureSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(CaptureSyncProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly storage: StorageService,
    private readonly adapters: CaptureAdapterRegistry,
    private readonly quotas: QuotaService,
    @InjectQueue('xml-ingest') private readonly ingestQueue: Queue,
  ) {
    super();
  }

  override async process(job: Job<CaptureSyncJobData>): Promise<void> {
    const { tenantId, captureJobId, credentialId, clientId } = job.data;

    // R3-B2: worker respeita TenantAccessPolicy (não importa em PAST_DUE/SUSPENDED/trial expirado).
    const accessSnapshot = await this.prisma.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true, trialEndsAt: true },
      });
      if (!tenant) return null;
      const latestSub = await tx.subscription.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        select: { currentPeriodEnd: true },
      });
      return {
        status: tenant.status as TenantStatusName,
        trialEndsAt: tenant.trialEndsAt,
        canceledPeriodEnd: latestSub?.currentPeriodEnd ?? null,
      };
    });
    if (!accessSnapshot) {
      await this.failJob(tenantId, captureJobId, 'Escritório não encontrado');
      return;
    }
    const accessLevel = resolveTenantAccess(accessSnapshot);
    if (accessLevel !== 'FULL') {
      this.logger.warn(
        {
          tenantId,
          captureJobId,
          accessLevel,
          status: accessSnapshot.status,
        },
        'Captura encerrada sem importar: tenant sem acesso FULL',
      );
      await this.failJob(
        tenantId,
        captureJobId,
        accessLevel === 'READ_ONLY'
          ? ErrorCodes.TENANT_PAST_DUE
          : ErrorCodes.TENANT_ACCESS_DENIED,
      );
      return;
    }

    const credential = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.integrationCredential.findFirst({
        where: { id: credentialId, tenantId },
      });
    });

    if (!credential || !credential.active) {
      await this.failJob(tenantId, captureJobId, 'Credencial ausente ou inativa');
      return;
    }

    if (
      credential.provider === 'WHATSAPP_META' ||
      !isCaptureProvider(credential.provider)
    ) {
      await this.failJob(
        tenantId,
        captureJobId,
        'Provedor não é de captura de XML',
      );
      return;
    }

    const resolvedClientId = clientId ?? credential.clientId;
    if (!resolvedClientId) {
      await this.failJob(
        tenantId,
        captureJobId,
        'clientId obrigatório para captura',
      );
      return;
    }

    const client = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.client.findFirst({
        where: { id: resolvedClientId, tenantId },
        select: { cnpj: true },
      });
    });
    if (!client) {
      await this.failJob(tenantId, captureJobId, 'Cliente não encontrado');
      return;
    }

    await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.captureJob.update({
        where: { id: captureJobId },
        data: {
          status: 'RUNNING',
          startedAt: new Date(),
          cursorBefore: credential.lastNsu,
        },
      });
    });

    let credentials: Record<string, string>;
    try {
      credentials = JSON.parse(this.crypto.decrypt(credential.credentialsEnc)) as Record<
        string,
        string
      >;
    } catch {
      await this.failJob(tenantId, captureJobId, 'Falha ao decifrar credenciais');
      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.integrationCredential.update({
          where: { id: credential.id },
          data: { lastError: 'decrypt_failed' },
        });
      });
      return;
    }

    try {
      const adapter = this.adapters.get(credential.provider);
      const result = await adapter.fetchSinceCursor({
        cnpj: client.cnpj,
        credentials,
        lastNsu: credential.lastNsu,
        limit: 100,
      });

      let docsImported = 0;
      if (result.documents.length > 0) {
        const zip = new AdmZip();
        for (const doc of result.documents) {
          zip.addFile(`${doc.accessKey44}.xml`, Buffer.from(doc.xmlUtf8, 'utf8'));
        }
        const competence = competenceFromIso(
          result.documents[0]?.issuedAt ?? new Date().toISOString(),
        );
        const batchId = randomUUID();
        const archiveKey = `${tenantId}/${resolvedClientId}/${competence}/${batchId}/archive.zip`;
        await this.storage.putObject(
          archiveKey,
          zip.toBuffer(),
          'application/zip',
        );

        try {
          await this.prisma.withTenant(tenantId, async (tx) => {
            await this.quotas.reserveXmlQuota(
              tx,
              tenantId,
              result.documents.length,
            );
            await tx.xmlBatch.create({
              data: {
                id: batchId,
                tenantId,
                clientId: resolvedClientId,
                source: credential.provider as
                  | 'SIEG'
                  | 'QIVE'
                  | 'FOCUS_NFE'
                  | 'NUVEM_FISCAL',
                status: 'QUEUED',
                competence,
                totalFiles: result.documents.length,
                processedFiles: 0,
                failedFiles: 0,
                r2ArchiveKey: archiveKey,
                uploadedBy: null,
              },
            });
          });
        } catch (error) {
          if (
            error instanceof ApiException &&
            error.code === ErrorCodes.TENANT_QUOTA_EXCEEDED
          ) {
            await this.failJob(
              tenantId,
              captureJobId,
              ErrorCodes.TENANT_QUOTA_EXCEEDED,
            );
            return;
          }
          throw error;
        }

        await this.ingestQueue.add(
          'ingest',
          {
            tenantId,
            batchId,
            clientId: resolvedClientId,
            competence,
            archiveKey,
            container: 'ZIP',
            origin: credential.provider as
              | 'SIEG'
              | 'QIVE'
              | 'FOCUS_NFE'
              | 'NUVEM_FISCAL',
            // Cota já reservada acima — xml-ingest não reserva de novo (R3-B1).
            quotaReserved: true,
            // Status terminal do lote espelha no capture_job (R3-B1).
            captureJobId,
          } satisfies XmlIngestJobData,
          {
            attempts: 3,
            backoff: { type: 'exponential', delay: 5_000 },
          },
        );
        docsImported = result.documents.length;
      }

      // Com lote enfileirado: job permanece RUNNING até o xml-ingest terminar
      // (COMPLETED/FAILED). Sem docs: COMPLETED imediato.
      const batchPending = docsImported > 0;
      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.captureJob.update({
          where: { id: captureJobId },
          data: {
            status: batchPending ? 'RUNNING' : 'COMPLETED',
            cursorAfter: result.nextNsu,
            docsFound: result.documents.length,
            docsImported,
            finishedAt: batchPending ? null : new Date(),
            errorMessage: null,
          },
        });
        await tx.integrationCredential.update({
          where: { id: credential.id },
          data: {
            lastNsu: result.nextNsu ?? credential.lastNsu,
            lastSyncedAt: new Date(),
            lastError: null,
          },
        });
      });
    } catch (error) {
      const message =
        error instanceof Error ? sanitizeError(error.message) : 'capture_failed';
      this.logger.warn(`capture-sync failed: ${message}`);
      await this.failJob(tenantId, captureJobId, message);
      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.integrationCredential.update({
          where: { id: credential.id },
          data: { lastError: message },
        });
      });
      throw error;
    }
  }

  private async failJob(
    tenantId: string,
    captureJobId: string,
    errorMessage: string,
  ): Promise<void> {
    await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.captureJob.update({
        where: { id: captureJobId },
        data: {
          status: 'FAILED',
          errorMessage: sanitizeError(errorMessage),
          finishedAt: new Date(),
        },
      });
    });
  }
}

function isCaptureProvider(provider: string): provider is CaptureProvider {
  return (
    provider === 'SIEG' ||
    provider === 'QIVE' ||
    provider === 'FOCUS_NFE' ||
    provider === 'NUVEM_FISCAL'
  );
}

function competenceFromIso(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function sanitizeError(message: string): string {
  return message
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/api[_-]?key[=:]\s*\S+/gi, 'api_key=[redacted]')
    .replace(/token[=:]\s*\S+/gi, 'token=[redacted]')
    .slice(0, 500);
}
