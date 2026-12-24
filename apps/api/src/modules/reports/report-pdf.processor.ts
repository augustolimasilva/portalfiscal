import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import type { Job } from 'bullmq';
import type { Prisma } from '@saas-fiscal/database';

import { PrismaService } from '../../common/prisma/prisma.service';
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

    const pdf = await renderWhiteLabelPdf({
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
      footerExtra: [...footerExtra, CRC_DISCLAIMER],
    });

    const key =
      report.r2FileKey && report.r2FileKey.length > 0
        ? report.r2FileKey
        : `${tenantId}/${report.clientId}/${report.competence}/reports/${reportId}.pdf`;

    await this.storage.putObject(key, pdf, 'application/pdf');

    await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.report.update({
        where: { id: reportId },
        data: {
          r2FileKey: key,
          deliveryStatus: 'GENERATED',
          metadataJson: {
            ...metadata,
            pdfGeneratedAt: new Date().toISOString(),
            pdfBytes: pdf.length,
          } as Prisma.InputJsonValue,
        },
      });
    });
  }
}
