import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import {
  ASAAS_BILLING_ADAPTER,
  HttpAsaasBillingAdapter,
  MockAsaasBillingAdapter,
} from './asaas-billing.adapter';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { BillingWebhookController } from './billing-webhook.controller';
import { BillingWebhookProcessor } from './billing-webhook.processor';
import { BillingWebhookService } from './billing-webhook.service';
import { PlanLimitsService } from './plan-limits.service';
import { QuotaService } from './quota.service';
import { TenantLimitOverridesService } from './tenant-limit-overrides.service';

export function createAsaasAdapter() {
  const mode = (process.env.ASAAS_MODE ?? process.env.NODE_ENV ?? 'development')
    .toLowerCase();
  if (mode === 'mock' || mode === 'test') {
    return new MockAsaasBillingAdapter();
  }
  if (!process.env.ASAAS_API_KEY) {
    // Em produção (e em qualquer modo não-mock) não há fallback silencioso.
    throw new Error(
      'ASAAS_API_KEY é obrigatório quando ASAAS_MODE não é mock/test',
    );
  }
  return new HttpAsaasBillingAdapter();
}

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'billing-webhook',
      defaultJobOptions: {
        attempts: 10,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    }),
  ],
  controllers: [BillingController, BillingWebhookController],
  providers: [
    PlanLimitsService,
    QuotaService,
    BillingService,
    BillingWebhookService,
    BillingWebhookProcessor,
    TenantLimitOverridesService,
    {
      provide: ASAAS_BILLING_ADAPTER,
      useFactory: createAsaasAdapter,
    },
  ],
  exports: [
    PlanLimitsService,
    QuotaService,
    BillingService,
    TenantLimitOverridesService,
    ASAAS_BILLING_ADAPTER,
  ],
})
export class BillingModule {}
