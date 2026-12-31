import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';

import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { BillingWebhookService } from './billing-webhook.service';

@Processor('billing-webhook', {
  concurrency: 4,
})
export class BillingWebhookProcessor extends WorkerHost {
  private readonly logger = new Logger(BillingWebhookProcessor.name);

  constructor(
    private readonly webhooks: BillingWebhookService,
    private readonly platformPrisma: PlatformPrismaService,
    @InjectQueue('billing-webhook') private readonly queue: Queue,
  ) {
    super();
  }

  async process(job: Job<{ asaasEventId: string }>): Promise<void> {
    const asaasEventId = job.data.asaasEventId;
    try {
      await this.webhooks.processEvent(asaasEventId);
    } catch (error) {
      this.logger.warn(
        {
          asaasEventId,
          err: error instanceof Error ? error.message : 'unknown',
        },
        'Falha ao processar webhook Asaas',
      );
      throw error;
    }
  }

  /** Reenfileira RECEIVED antigos e FAILED com attempts < 10 (sweep 60s). */
  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<void> {
    const cutoff = new Date(Date.now() - 60_000);
    const stale = await this.platformPrisma.billingWebhookEvent.findMany({
      where: {
        OR: [
          { status: 'RECEIVED', receivedAt: { lt: cutoff } },
          { status: 'FAILED', attempts: { lt: 10 } },
        ],
      },
      take: 50,
      orderBy: { receivedAt: 'asc' },
      select: { asaasEventId: true },
    });

    for (const row of stale) {
      await this.queue.add(
        'asaas-webhook',
        { asaasEventId: row.asaasEventId },
        {
          jobId: `sweep:${row.asaasEventId}:${Date.now()}`,
          removeOnComplete: 100,
          removeOnFail: 500,
        },
      );
    }
  }
}
