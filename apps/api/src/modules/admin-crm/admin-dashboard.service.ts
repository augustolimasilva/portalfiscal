import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { currentMonthWindowUtc } from '@saas-fiscal/shared';
import type { Queue } from 'bullmq';

import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { computeMrrCents } from './admin-mrr';

const QUEUE_NAMES = [
  'xml-ingest',
  'rtc-audit',
  'report-pdf',
  'whatsapp-send',
  'ai-classify',
  'capture-sync',
  'billing-webhook',
] as const;

@Injectable()
export class AdminDashboardService {
  private readonly logger = new Logger(AdminDashboardService.name);

  constructor(
    private readonly platformPrisma: PlatformPrismaService,
    @InjectQueue('xml-ingest') private readonly xmlIngest: Queue,
    @InjectQueue('rtc-audit') private readonly rtcAudit: Queue,
    @InjectQueue('report-pdf') private readonly reportPdf: Queue,
    @InjectQueue('whatsapp-send') private readonly whatsappSend: Queue,
    @InjectQueue('ai-classify') private readonly aiClassify: Queue,
    @InjectQueue('capture-sync') private readonly captureSync: Queue,
    @InjectQueue('billing-webhook') private readonly billingWebhook: Queue,
  ) {}

  async getDashboard(now: Date = new Date()) {
    const { startUtc, endUtc } = currentMonthWindowUtc(now);

    const [
      activeSubscriptions,
      tenantsActive,
      tenantsTrial,
      tenantsPastDue,
      tenantsSuspended,
      xmlsMonth,
      aiCreditsMonth,
      queues,
    ] = await Promise.all([
      this.platformPrisma.subscription.findMany({
        where: { status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        select: {
          tenantId: true,
          status: true,
          createdAt: true,
          plan: { select: { priceCents: true } },
          tenant: { select: { status: true } },
        },
      }),
      this.platformPrisma.tenant.count({ where: { status: 'ACTIVE' } }),
      this.platformPrisma.tenant.count({ where: { status: 'TRIAL' } }),
      this.platformPrisma.tenant.count({ where: { status: 'PAST_DUE' } }),
      this.platformPrisma.tenant.count({ where: { status: 'SUSPENDED' } }),
      this.platformPrisma.xmlBatch.aggregate({
        where: { createdAt: { gte: startUtc, lt: endUtc } },
        _sum: { totalFiles: true },
      }),
      this.platformPrisma.aiUsageLog.aggregate({
        where: { createdAt: { gte: startUtc, lt: endUtc } },
        _sum: { credits: true },
      }),
      this.collectQueueHealth(),
    ]);

    const mrrCents = computeMrrCents(
      activeSubscriptions.map((row) => ({
        tenantId: row.tenantId,
        tenantStatus: row.tenant.status,
        subscriptionStatus: row.status,
        priceCents: row.plan.priceCents,
        createdAt: row.createdAt,
      })),
    );

    return {
      mrrCents,
      tenants: {
        active: tenantsActive,
        trial: tenantsTrial,
        delinquent: tenantsPastDue + tenantsSuspended,
        pastDue: tenantsPastDue,
        suspended: tenantsSuspended,
      },
      usage: {
        xmlsMonth: xmlsMonth._sum.totalFiles ?? 0,
        aiCreditsMonth: aiCreditsMonth._sum.credits ?? 0,
        monthStart: startUtc.toISOString(),
        monthEnd: endUtc.toISOString(),
      },
      queues,
    };
  }

  private async collectQueueHealth() {
    const map: Record<string, Queue> = {
      'xml-ingest': this.xmlIngest,
      'rtc-audit': this.rtcAudit,
      'report-pdf': this.reportPdf,
      'whatsapp-send': this.whatsappSend,
      'ai-classify': this.aiClassify,
      'capture-sync': this.captureSync,
      'billing-webhook': this.billingWebhook,
    };

    const result: Array<{
      name: string;
      waiting: number;
      active: number;
      delayed: number;
      failed: number;
      paused: boolean;
    }> = [];

    for (const name of QUEUE_NAMES) {
      const queue = map[name];
      if (!queue) continue;
      try {
        const [waiting, active, delayed, failed, isPaused] = await Promise.all([
          queue.getWaitingCount(),
          queue.getActiveCount(),
          queue.getDelayedCount(),
          queue.getFailedCount(),
          queue.isPaused(),
        ]);
        result.push({
          name,
          waiting,
          active,
          delayed,
          failed,
          paused: isPaused,
        });
      } catch (error) {
        this.logger.warn(
          `Falha ao ler saúde da fila ${name}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        result.push({
          name,
          waiting: 0,
          active: 0,
          delayed: 0,
          failed: 0,
          paused: false,
        });
      }
    }

    return result;
  }
}
