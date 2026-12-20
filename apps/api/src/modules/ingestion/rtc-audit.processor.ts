import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Prisma } from '@saas-fiscal/database';
import type { Job } from 'bullmq';

import { PrismaService } from '../../common/prisma/prisma.service';
import { FiscalCatalogSyncService } from '../fiscal-engine/fiscal-catalog-sync.service';
import { FiscalEngineService } from '../fiscal-engine/fiscal-engine.service';
import type { TaxRegimeKind } from '../fiscal-engine/fiscal-engine.types';
import { BatchProgressService } from './batch-progress.service';
import type { RtcAuditJobData } from './ingestion.service';
import { StorageService } from './storage.service';
import { parseFiscalXml } from './xml-parser';

@Processor('rtc-audit', {
  concurrency: 8,
  lockDuration: 45_000,
})
export class RtcAuditProcessor extends WorkerHost {
  private readonly logger = new Logger(RtcAuditProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: FiscalEngineService,
    private readonly catalogSync: FiscalCatalogSyncService,
    private readonly storage: StorageService,
    private readonly progress: BatchProgressService,
  ) {
    super();
  }

  async process(job: Job<RtcAuditJobData>): Promise<void> {
    const { tenantId, batchId, clientId, invoiceId, competence, taxRegime } =
      job.data;

    const meta = await this.catalogSync.getActiveVersionMeta();
    if (!meta) {
      // Garante versão ativa (mock sync) antes de gravar findings.
      await this.catalogSync.syncIfNeeded('manual');
    }
    const version =
      (await this.catalogSync.getActiveVersionMeta()) ??
      (await this.ensureFallbackVersion());

    const invoice = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.invoice.findFirst({
        where: { id: invoiceId, tenantId },
        include: { items: true },
      });
    });

    if (!invoice) {
      this.logger.warn(`Invoice ${invoiceId} não encontrada`);
      return;
    }

    const xmlBuffer = await this.storage.getObject(invoice.r2XmlKey);
    const xmlText = xmlBuffer.toString('utf8');
    const parsed = parseFiscalXml(xmlText);

    const audit = await this.engine.auditInvoice({
      accessKey44: invoice.accessKey44,
      xmlContent: xmlText,
      competence,
      taxRegime: taxRegime as TaxRegimeKind,
      crt: parsed.crt,
      items: invoice.items.map((item) => {
        const parsedItem = parsed.items.find(
          (p) => p.itemNumber === item.itemNumber,
        );
        return {
          itemNumber: item.itemNumber,
          ncm: item.ncm,
          cfop: item.cfop,
          xProd: item.xProd,
          totalValueBrl: item.totalValueBrl.toFixed(2),
          declaredCst: item.declaredCst,
          declaredCclasstrib: item.declaredCclasstrib,
          declaredCbsBrl: item.declaredCbsBrl.toFixed(2),
          declaredIbsBrl: item.declaredIbsBrl.toFixed(2),
          hasIbscbsGroup: parsedItem?.hasIbscbsGroup ?? false,
        };
      }),
    });

    await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          calcCbsBrl: new Prisma.Decimal(audit.calcCbsBrl),
          calcIbsBrl: new Prisma.Decimal(audit.calcIbsBrl),
          xsdValid: audit.xsdValid,
          rtcLatencyMs: audit.rtcLatencyMs,
        },
      });

      for (const itemResult of audit.items) {
        const target = invoice.items.find(
          (i) => i.itemNumber === itemResult.itemNumber,
        );
        if (!target) continue;
        await tx.invoiceItem.update({
          where: { id: target.id },
          data: {
            calcCbsBrl: new Prisma.Decimal(itemResult.calcCbsBrl),
            calcIbsBrl: new Prisma.Decimal(itemResult.calcIbsBrl),
          },
        });
      }

      // Substitui findings abertos desta nota nesta competência (reprocessamento).
      await tx.fiscalFinding.deleteMany({
        where: {
          tenantId,
          invoiceId,
          status: { in: ['OPEN', 'IN_REVIEW', 'MANUAL_REVIEW'] },
        },
      });

      for (const finding of audit.findings) {
        const item = finding.itemNumber
          ? invoice.items.find((i) => i.itemNumber === finding.itemNumber)
          : undefined;
        await tx.fiscalFinding.create({
          data: {
            tenantId,
            clientId,
            invoiceId,
            invoiceItemId: item?.id,
            competence,
            fiscalRuleVersionId: version.fiscalRuleVersionId,
            code: finding.code,
            severity: finding.severity,
            riskBrl: new Prisma.Decimal(finding.riskBrl),
            title: finding.title,
            detailsJson: finding.detailsJson as Prisma.InputJsonValue,
            legalBasisRef: finding.legalBasisRef,
            legalBasisText: finding.legalBasisText,
            status: finding.status,
          },
        });
      }
    });

    await this.refreshBatchProgress(tenantId, batchId);
  }

  private async refreshBatchProgress(
    tenantId: string,
    batchId: string,
  ): Promise<void> {
    const snapshot = await this.prisma.withTenant(tenantId, async (tx) => {
      const batch = await tx.xmlBatch.findFirst({
        where: { id: batchId, tenantId },
      });
      if (!batch) return null;

      const invoices = await tx.invoice.findMany({
        where: { tenantId, batchId },
        select: { id: true, rtcLatencyMs: true },
      });
      const audited = invoices.filter((i) => i.rtcLatencyMs != null).length;
      const latencies = invoices
        .map((i) => i.rtcLatencyMs)
        .filter((v): v is number => v != null);
      const avgRtc =
        latencies.length > 0
          ? Math.round(
              latencies.reduce((a, b) => a + b, 0) / latencies.length,
            )
          : null;

      const ingestDone =
        batch.processedFiles >= batch.totalFiles && batch.totalFiles > 0;
      const auditDone = audited >= invoices.length && invoices.length > 0;
      // Se ingest falhou totalmente sem invoices, já está FAILED.
      let status = batch.status;
      if (batch.status === 'FAILED') {
        status = 'FAILED';
      } else if (ingestDone && (auditDone || invoices.length === 0)) {
        status =
          batch.failedFiles > 0
            ? 'PARTIAL_ERROR'
            : invoices.length === 0
              ? 'FAILED'
              : 'COMPLETED';
      } else {
        status = 'PROCESSING';
      }

      const updated = await tx.xmlBatch.update({
        where: { id: batchId },
        data: {
          status,
          avgRtcLatencyMs: avgRtc,
          finishedAt:
            status === 'COMPLETED' ||
            status === 'PARTIAL_ERROR' ||
            status === 'FAILED'
              ? new Date()
              : null,
        },
      });

      return updated;
    });

    if (!snapshot) return;

    const percent =
      snapshot.totalFiles > 0
        ? Math.min(
            100,
            Math.round(
              (snapshot.processedFiles / snapshot.totalFiles) * 100,
            ),
          )
        : 0;

    await this.progress.publish({
      batchId,
      status: snapshot.status,
      processedFiles: snapshot.processedFiles,
      totalFiles: snapshot.totalFiles,
      failedFiles: snapshot.failedFiles,
      percent:
        snapshot.status === 'COMPLETED' ||
        snapshot.status === 'PARTIAL_ERROR' ||
        snapshot.status === 'FAILED'
          ? 100
          : percent,
    });
  }

  private async ensureFallbackVersion(): Promise<{
    fiscalRuleVersionId: string;
    rtcRegularVersion: string;
    cclasstribDate: string;
    siscomexNcmDate: string;
  }> {
    const synced = await this.catalogSync.syncIfNeeded('manual');
    const meta = await this.catalogSync.getActiveVersionMeta();
    if (!meta) {
      throw new Error(
        `Sem fiscal_rule_version ativa após sync (synced=${synced.synced})`,
      );
    }
    return meta;
  }
}
