import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Prisma } from '@saas-fiscal/database';
import { ErrorCodes } from '@saas-fiscal/shared';
import { UnrecoverableError, type Job, type Queue } from 'bullmq';

import {
  decideWorkerWriteAccess,
  isAdminBatchReprocessJob,
  loadWorkerTenantAccessSnapshot,
} from '../../common/access/worker-tenant-access';
import { ApiException } from '../../common/errors/api.exception';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QuotaService } from '../billing/quota.service';
import { FiscalEngineService } from '../fiscal-engine/fiscal-engine.service';
import { BatchProgressService } from './batch-progress.service';
import type { RtcAuditJobData } from './ingestion.service';
import { StorageService } from './storage.service';
import {
  resolveXmlIngestExtraction,
  xmlIngestQuotaAlreadyReserved,
  type XmlIngestJobData,
} from './xml-ingest.payload';
import {
  parseFiscalXmlDocuments,
  type ParsedInvoice,
} from './xml-parser';
import {
  extractXmlsFromZip,
  MAX_XMLS_PER_BATCH,
  type ExtractedXml,
} from './zip-extractor';

@Processor('xml-ingest', {
  concurrency: 4,
  lockDuration: 120_000,
})
export class XmlIngestProcessor extends WorkerHost {
  private readonly logger = new Logger(XmlIngestProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly engine: FiscalEngineService,
    private readonly progress: BatchProgressService,
    private readonly quotas: QuotaService,
    @InjectQueue('rtc-audit') private readonly auditQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<XmlIngestJobData>): Promise<void> {
    const {
      tenantId,
      batchId,
      clientId,
      competence,
      archiveKey,
      captureJobId,
      reprocessCount,
    } = job.data;

    const adminReprocess = isAdminBatchReprocessJob(job.data);

    // Espelha TenantAccessGuard da borda HTTP (upload). Reprocessamento
    // backoffice (#70) passa `reprocessCount` e não revalida o status.
    if (!adminReprocess) {
      const snapshot = await loadWorkerTenantAccessSnapshot(
        this.prisma,
        tenantId,
      );
      if (!snapshot) {
        await this.failTenantAccess(
          tenantId,
          batchId,
          captureJobId,
          ErrorCodes.TENANT_ACCESS_DENIED,
          'BLOCKED',
          'tenant_missing',
        );
        throw new UnrecoverableError(ErrorCodes.TENANT_ACCESS_DENIED);
      }
      const decision = decideWorkerWriteAccess(snapshot);
      if (!decision.allow) {
        await this.failTenantAccess(
          tenantId,
          batchId,
          captureJobId,
          decision.code,
          decision.accessLevel,
          snapshot.status,
        );
        throw new UnrecoverableError(decision.code);
      }
    }

    let extraction;
    try {
      extraction = resolveXmlIngestExtraction(job.data);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `xml-ingest payload inválido batchId=${batchId} tenantId=${tenantId}: ${message}`,
      );
      await this.markBatchFailed(tenantId, batchId, message, captureJobId);
      await this.progress.publish({
        batchId,
        status: 'FAILED',
        processedFiles: 0,
        totalFiles: 0,
        failedFiles: 0,
        percent: 100,
      });
      throw error;
    }

    this.logger.log(
      `xml-ingest start batchId=${batchId} container=${extraction.container} origin=${extraction.originForLog ?? 'n/a'}`,
    );

    const expectedReprocessCount = await this.prisma.withTenant(
      tenantId,
      async (tx) => {
        const current = await tx.xmlBatch.findUnique({
          where: { id: batchId },
          select: { reprocessCount: true },
        });
        // Nunca inclui `source` — origem legível permanece em xml_batches.source.
        await tx.xmlBatch.update({
          where: { id: batchId },
          data: { status: 'PROCESSING', startedAt: new Date() },
        });
        return current?.reprocessCount ?? 0;
      },
    );

    if (
      reprocessCount != null &&
      reprocessCount !== expectedReprocessCount
    ) {
      this.logger.warn(
        `Ignorando job obsoleto batch=${batchId} expected=${expectedReprocessCount} job=${reprocessCount}`,
      );
      return;
    }

    const archive = await this.storage.getObject(archiveKey);
    let files: ExtractedXml[];
    try {
      if (extraction.container === 'XML') {
        files = [
          {
            fileName: archiveKey.split('/').pop() ?? 'upload.xml',
            content: archive,
          },
        ];
      } else {
        files = await extractXmlsFromZip(archive);
        if (files.length > MAX_XMLS_PER_BATCH) {
          throw new Error(`Mais de ${MAX_XMLS_PER_BATCH} XMLs`);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.finishIfSameReprocess(tenantId, batchId, expectedReprocessCount, {
        status: 'FAILED',
        errorSummary: message,
        finishedAt: new Date(),
      });
      await this.syncLinkedCaptureJob(
        tenantId,
        captureJobId,
        'FAILED',
        message,
      );
      await this.progress.publish({
        batchId,
        status: 'FAILED',
        processedFiles: 0,
        totalFiles: 0,
        failedFiles: 0,
        percent: 100,
      });
      throw error;
    }

    // ZIP upload: reserva cota após extração. XML unitário já reservou 1 no upload.
    // Captura / reprocessamento backoffice: `quotaReserved` (R3-B1 / #70) — não reservar de novo.
    if (
      extraction.container !== 'XML' &&
      !xmlIngestQuotaAlreadyReserved(job.data)
    ) {
      try {
        await this.prisma.withTenant(tenantId, async (tx) => {
          await this.quotas.reserveXmlQuota(tx, tenantId, files.length);
          await tx.xmlBatch.update({
            where: { id: batchId },
            data: { totalFiles: files.length },
          });
        });
      } catch (error) {
        const quotaHit =
          error instanceof ApiException &&
          error.code === ErrorCodes.TENANT_QUOTA_EXCEEDED;
        const errorSummary = quotaHit
          ? ErrorCodes.TENANT_QUOTA_EXCEEDED
          : error instanceof Error
            ? error.message
            : String(error);
        await this.finishIfSameReprocess(
          tenantId,
          batchId,
          expectedReprocessCount,
          {
            status: 'FAILED',
            errorSummary,
            totalFiles: 0,
            finishedAt: new Date(),
          },
        );
        await this.syncLinkedCaptureJob(
          tenantId,
          captureJobId,
          'FAILED',
          errorSummary,
        );
        await this.progress.publish({
          batchId,
          status: 'FAILED',
          processedFiles: 0,
          totalFiles: 0,
          failedFiles: 0,
          percent: 100,
        });
        if (quotaHit) return;
        throw error;
      }
    } else {
      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.xmlBatch.update({
          where: { id: batchId },
          data: { totalFiles: files.length },
        });
      });
    }

    const client = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.client.findFirst({
        where: { id: clientId, tenantId },
        select: { taxRegime: true },
      });
    });
    const taxRegime = client?.taxRegime ?? 'LUCRO_PRESUMIDO';

    let processed = 0;
    let failed = 0;
    const errors: string[] = [];

    for (const file of files) {
      try {
        const xmlText = file.content.toString('utf8');
        const documents = parseFiscalXmlDocuments(xmlText);
        const xsd = await this.engine.validateXml(xmlText);

        for (const parsed of documents) {
          await this.persistParsedInvoice({
            tenantId,
            clientId,
            competence,
            batchId,
            taxRegime,
            xmlText,
            fileContent: file.content,
            parsed,
            xsdValid: xsd.valid,
            adminReprocess,
          });
        }

        processed += 1;
      } catch (error) {
        failed += 1;
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${file.fileName}: ${message}`);
        this.logger.warn(`Falha ao ingerir ${file.fileName}: ${message}`);
        processed += 1;
      }

      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.xmlBatch.update({
          where: { id: batchId },
          data: {
            processedFiles: processed,
            failedFiles: failed,
            errorSummary: errors.length ? errors.slice(0, 20).join('\n') : null,
          },
        });
      });

      await this.progress.publish({
        batchId,
        status: 'PROCESSING',
        processedFiles: processed,
        totalFiles: files.length,
        failedFiles: failed,
        percent: Math.round((processed / files.length) * 100),
      });
    }

    // Status intermediário: rtc-audit conclui o lote (ou dedupe já auditado).
    if (failed === files.length) {
      const errorSummary = errors.slice(0, 20).join('\n');
      await this.finishIfSameReprocess(
        tenantId,
        batchId,
        expectedReprocessCount,
        {
          status: 'FAILED',
          errorSummary,
          finishedAt: new Date(),
        },
      );
      await this.syncLinkedCaptureJob(
        tenantId,
        captureJobId,
        'FAILED',
        errorSummary,
      );
      await this.progress.publish({
        batchId,
        status: 'FAILED',
        processedFiles: processed,
        totalFiles: files.length,
        failedFiles: failed,
        percent: 100,
      });
    } else {
      // Ingest OK: capture_job COMPLETED agora (lote pode seguir PROCESSING no rtc-audit).
      // Se o lote já fechar aqui (dedupe auditado), markDedupedBatchProgress reforça.
      await this.syncLinkedCaptureJob(tenantId, captureJobId, 'COMPLETED');
      await this.markDedupedBatchProgress(tenantId, batchId, captureJobId);
    }
  }

  private async persistParsedInvoice(input: {
    tenantId: string;
    clientId: string;
    competence: string;
    batchId: string;
    taxRegime: string;
    xmlText: string;
    fileContent: Buffer;
    parsed: ParsedInvoice;
    xsdValid: boolean;
    adminReprocess: boolean;
  }): Promise<void> {
    const {
      tenantId,
      clientId,
      competence,
      batchId,
      taxRegime,
      fileContent,
      parsed,
      xsdValid,
      adminReprocess,
    } = input;

    const xmlKey = `${tenantId}/${clientId}/${competence}/${batchId}/xmls/${parsed.accessKey44}.xml`;
    await this.storage.putObject(xmlKey, fileContent, 'application/xml');

    const invoiceId = await this.prisma.withTenant(tenantId, async (tx) => {
      const existing = await tx.invoice.findUnique({
        where: {
          tenantId_accessKey44: {
            tenantId,
            accessKey44: parsed.accessKey44,
          },
        },
        select: { id: true, rtcLatencyMs: true },
      });

      if (existing) {
        await tx.invoice.update({
          where: { id: existing.id },
          data: { batchId },
        });
        return existing.id;
      }

      const created = await tx.invoice.create({
        data: {
          tenantId,
          clientId,
          batchId,
          accessKey44: parsed.accessKey44,
          docType: parsed.docType,
          direction: parsed.direction,
          competence,
          issuedAt: parsed.issuedAt,
          issuerCnpj: parsed.issuerCnpj,
          recipientCnpj: parsed.recipientCnpj,
          totalAmountBrl: new Prisma.Decimal(parsed.totalAmountBrl),
          declaredCbsBrl: new Prisma.Decimal(parsed.declaredCbsBrl),
          declaredIbsBrl: new Prisma.Decimal(parsed.declaredIbsBrl),
          r2XmlKey: xmlKey,
          xsdValid,
          items: {
            create: parsed.items.map((item) => ({
              tenantId,
              itemNumber: item.itemNumber,
              productCode: item.productCode,
              xProd: item.xProd,
              ncm: item.ncm,
              cfop: item.cfop,
              quantity: new Prisma.Decimal(item.quantity),
              unitValueBrl: new Prisma.Decimal(item.unitValueBrl),
              totalValueBrl: new Prisma.Decimal(item.totalValueBrl),
              declaredCst: item.declaredCst,
              declaredCclasstrib: item.declaredCclasstrib,
              declaredCbsBrl: new Prisma.Decimal(item.declaredCbsBrl),
              declaredIbsBrl: new Prisma.Decimal(item.declaredIbsBrl),
            })),
          },
        },
        select: { id: true },
      });

      for (const item of parsed.items) {
        const normalizedDescription = item.xProd
          .toLowerCase()
          .normalize('NFD')
          .replace(/\p{M}/gu, '')
          .slice(0, 200);
        await tx.clientProductCatalog.upsert({
          where: {
            tenantId_clientId_ncm_normalizedDescription: {
              tenantId,
              clientId,
              ncm: item.ncm,
              normalizedDescription,
            },
          },
          create: {
            tenantId,
            clientId,
            ncm: item.ncm,
            normalizedDescription,
            sampleDescription: item.xProd.slice(0, 200),
            suggestedCst: item.declaredCst,
            suggestedCclasstrib: item.declaredCclasstrib,
            status: 'PENDING_AI',
          },
          update: {
            sampleDescription: item.xProd.slice(0, 200),
            occurrencesCount: { increment: 1 },
          },
        });
      }

      return created.id;
    });

    const needsAudit = await this.prisma.withTenant(tenantId, async (tx) => {
      const inv = await tx.invoice.findUnique({
        where: { id: invoiceId },
        select: { rtcLatencyMs: true },
      });
      return inv?.rtcLatencyMs == null;
    });

    if (needsAudit) {
      await this.auditQueue.add(
        'audit',
        {
          tenantId,
          batchId,
          clientId,
          invoiceId,
          competence,
          taxRegime,
          ...(adminReprocess ? { adminReprocess: true as const } : {}),
        } satisfies RtcAuditJobData,
        {
          attempts: 4,
          backoff: { type: 'exponential', delay: 3_000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      );
    } else {
      await this.markDedupedBatchProgress(tenantId, batchId);
    }
  }

  /**
   * Bloqueio de TenantAccessPolicy: FAILED definitivo, zera totalFiles
   * (libera cota reservada), sem resultado parcial.
   */
  private async failTenantAccess(
    tenantId: string,
    batchId: string,
    captureJobId: string | undefined,
    code: string,
    accessLevel: string,
    status: string,
  ): Promise<void> {
    this.logger.warn(
      {
        tenantId,
        batchId,
        accessLevel,
        status,
        code,
      },
      'xml-ingest encerrado sem processar: tenant sem acesso FULL',
    );
    try {
      await this.prisma.withTenant(tenantId, async (tx) => {
        const existing = await tx.xmlBatch.findFirst({
          where: { id: batchId, tenantId },
          select: { id: true },
        });
        if (existing) {
          await tx.xmlBatch.update({
            where: { id: batchId },
            data: {
              status: 'FAILED',
              errorSummary: code,
              totalFiles: 0,
              processedFiles: 0,
              failedFiles: 0,
              finishedAt: new Date(),
            },
          });
        }
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `xml-ingest falha ao marcar TENANT_ACCESS batchId=${batchId}: ${message}`,
      );
    }
    await this.syncLinkedCaptureJob(tenantId, captureJobId, 'FAILED', code);
    await this.progress.publish({
      batchId,
      status: 'FAILED',
      processedFiles: 0,
      totalFiles: 0,
      failedFiles: 0,
      percent: 100,
    });
  }

  /**
   * Marca o lote como FAILED sem tocar em `source`.
   * Se o lote não existir no tenant (RLS / apagado / tenant divergente),
   * engole o erro de update para falha controlada do job.
   * Quando veio de captura, espelha FAILED no `capture_job` (R3-B1).
   */
  private async markBatchFailed(
    tenantId: string,
    batchId: string,
    errorSummary: string,
    captureJobId?: string,
  ): Promise<void> {
    try {
      await this.prisma.withTenant(tenantId, async (tx) => {
        const existing = await tx.xmlBatch.findFirst({
          where: { id: batchId, tenantId },
          select: { id: true },
        });
        if (!existing) {
          this.logger.warn(
            `xml-ingest lote ausente no tenant batchId=${batchId} tenantId=${tenantId}`,
          );
        } else {
          await tx.xmlBatch.update({
            where: { id: batchId },
            data: {
              status: 'FAILED',
              errorSummary,
              finishedAt: new Date(),
            },
          });
        }
      });
      // Sempre espelha FAILED no capture_job (mesmo se o lote sumiu / RLS).
      await this.syncLinkedCaptureJob(
        tenantId,
        captureJobId,
        'FAILED',
        errorSummary,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `xml-ingest falha ao marcar FAILED batchId=${batchId}: ${message}`,
      );
    }
  }

  /**
   * Espelha o status terminal do lote no capture_job vinculado (R3-B1).
   * Evita capture_job COMPLETED com lote FAILED.
   */
  private async syncLinkedCaptureJob(
    tenantId: string,
    captureJobId: string | undefined,
    status: 'COMPLETED' | 'FAILED',
    errorMessage?: string | null,
  ): Promise<void> {
    if (!captureJobId) return;
    try {
      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.captureJob.update({
          where: { id: captureJobId },
          data: {
            status,
            errorMessage:
              status === 'FAILED'
                ? (errorMessage ?? 'batch_failed').slice(0, 500)
                : null,
            finishedAt: new Date(),
          },
        });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `xml-ingest falha ao sincronizar captureJobId=${captureJobId}: ${message}`,
      );
    }
  }

  private async markDedupedBatchProgress(
    tenantId: string,
    batchId: string,
    captureJobId?: string,
  ): Promise<void> {
    const snapshot = await this.prisma.withTenant(tenantId, async (tx) => {
      const batch = await tx.xmlBatch.findFirst({
        where: { id: batchId, tenantId },
      });
      if (!batch) return null;

      const invoices = await tx.invoice.findMany({
        where: { tenantId, batchId },
        select: { rtcLatencyMs: true },
      });
      const pendingAudit = invoices.some((i) => i.rtcLatencyMs == null);
      if (pendingAudit) return null;

      const ingestDone =
        batch.processedFiles >= batch.totalFiles && batch.totalFiles > 0;
      if (!ingestDone) return null;

      return tx.xmlBatch.update({
        where: { id: batchId },
        data: {
          status: batch.failedFiles > 0 ? 'PARTIAL_ERROR' : 'COMPLETED',
          finishedAt: new Date(),
        },
      });
    });

    if (!snapshot) return;

    // PARTIAL_ERROR / COMPLETED do lote → capture_job COMPLETED (import concluído).
    if (
      snapshot.status === 'COMPLETED' ||
      snapshot.status === 'PARTIAL_ERROR'
    ) {
      await this.syncLinkedCaptureJob(tenantId, captureJobId, 'COMPLETED');
    } else if (snapshot.status === 'FAILED') {
      await this.syncLinkedCaptureJob(
        tenantId,
        captureJobId,
        'FAILED',
        snapshot.errorSummary,
      );
    }

    await this.progress.publish({
      batchId,
      status: snapshot.status,
      processedFiles: snapshot.processedFiles,
      totalFiles: snapshot.totalFiles,
      failedFiles: snapshot.failedFiles,
      percent: 100,
    });
  }

  /** Descarta escrita se o lote foi reprocessado enquanto o job rodava. */
  private async finishIfSameReprocess(
    tenantId: string,
    batchId: string,
    expectedReprocessCount: number,
    data: {
      status: 'FAILED' | 'PARTIAL_ERROR' | 'COMPLETED';
      errorSummary?: string;
      totalFiles?: number;
      finishedAt: Date;
    },
  ): Promise<boolean> {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const result = await tx.xmlBatch.updateMany({
        where: {
          id: batchId,
          reprocessCount: expectedReprocessCount,
        },
        data: {
          status: data.status,
          ...(data.errorSummary !== undefined
            ? { errorSummary: data.errorSummary }
            : {}),
          ...(data.totalFiles !== undefined
            ? { totalFiles: data.totalFiles }
            : {}),
          finishedAt: data.finishedAt,
        },
      });
      return result.count > 0;
    });
  }
}
