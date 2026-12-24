import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Prisma } from '@saas-fiscal/database';
import type { Job } from 'bullmq';

import { PrismaService } from '../../common/prisma/prisma.service';
import {
  PRICING_EXPORT_COLUMNS,
  toCsv,
  toXlsx,
  type PricingExportRow,
} from '../pricing/pricing-export';
import { StorageService } from '../ingestion/storage.service';
import { renderWhiteLabelPdf } from './white-label-pdf';

export type ReportPdfJobData = {
  tenantId: string;
  reportId: string;
};

@Processor('report-pdf', {
  concurrency: 2,
  lockDuration: 60_000,
})
export class ReportPdfProcessor extends WorkerHost {
  private readonly logger = new Logger(ReportPdfProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {
    super();
  }

  override async process(job: Job<ReportPdfJobData>): Promise<void> {
    const { tenantId, reportId } = job.data;
    const report = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.report.findFirst({
        where: { id: reportId, tenantId },
        include: {
          client: { select: { razaoSocial: true, cnpj: true } },
          tenant: {
            select: {
              name: true,
              logoUrl: true,
              primaryColorHex: true,
            },
          },
        },
      });
    });

    if (!report) {
      this.logger.warn(`Report ${reportId} não encontrado`);
      return;
    }

    const metadata =
      report.metadataJson &&
      typeof report.metadataJson === 'object' &&
      report.metadataJson !== null
        ? (report.metadataJson as Record<string, unknown>)
        : {};

    const format =
      typeof metadata.outputFormat === 'string'
        ? metadata.outputFormat
        : report.type.includes('CSV')
          ? 'csv'
          : report.type.includes('XLSX')
            ? 'xlsx'
            : 'pdf';

    let fileBuffer: Buffer;
    let contentType: string;
    let extension: string;

    if (format === 'csv' || format === 'xlsx') {
      const rows = Array.isArray(metadata.exportRows)
        ? (metadata.exportRows as PricingExportRow[])
        : [];
      if (format === 'csv') {
        fileBuffer = Buffer.from(toCsv(rows), 'utf8');
        contentType = 'text/csv; charset=utf-8';
        extension = 'csv';
      } else {
        fileBuffer = await toXlsx(rows);
        contentType =
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        extension = 'xlsx';
      }
    } else {
      const kpis = Array.isArray(metadata.kpis)
        ? (metadata.kpis as Array<{ label: string; value: string }>)
        : [];
      const bodyLines = Array.isArray(metadata.bodyLines)
        ? (metadata.bodyLines as string[])
        : [];
      const notices = Array.isArray(metadata.notices)
        ? (metadata.notices as string[])
        : [];
      const footerExtra = Array.isArray(metadata.footerExtra)
        ? (metadata.footerExtra as string[])
        : [];
      const singlePage =
        report.type === 'APURACAO_ASSISTIDA_PDF' ||
        metadata.singlePage === true;

      fileBuffer = await renderWhiteLabelPdf({
        title: report.title,
        tenantName: report.tenant.name,
        logoUrl: report.tenant.logoUrl,
        primaryColorHex: report.tenant.primaryColorHex ?? '#0F766E',
        fiscalRuleVersionId: report.fiscalRuleVersionId,
        competence: report.competence,
        kpis,
        bodyLines,
        notices,
        aiSummaryText: report.aiSummaryText,
        footerExtra,
        singlePage,
      });
      contentType = 'application/pdf';
      extension = 'pdf';
    }

    const key =
      report.r2FileKey && report.r2FileKey.length > 0
        ? report.r2FileKey.replace(/\.(pdf|csv|xlsx)$/i, `.${extension}`)
        : `${tenantId}/${report.clientId}/${report.competence}/reports/${reportId}.${extension}`;

    await this.storage.putObject(key, fileBuffer, contentType);

    await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.report.update({
        where: { id: reportId },
        data: {
          r2FileKey: key,
          deliveryStatus: 'GENERATED',
          metadataJson: {
            ...metadata,
            outputFormat: format,
            contentType,
            // Garante colunas conhecidas no metadado (sem recalcular).
            exportColumns:
              format === 'csv' || format === 'xlsx'
                ? [...PRICING_EXPORT_COLUMNS]
                : undefined,
            pdfGeneratedAt: new Date().toISOString(),
            fileBytes: fileBuffer.length,
          } as Prisma.InputJsonValue,
        },
      });
    });
  }
}
