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

/**
 * Resolve modo Asaas no padrão de `RTC_ENGINE_MODE` / `AI_GATEWAY_MODE`:
 * - `ASAAS_MODE=mock|test` → mock (bloqueado em production)
 * - `ASAAS_MODE=live` → HTTP (exige chave)
 * - sem modo: fora de production e sem chave → mock; caso contrário → live
 */
export function resolveAsaasMode(
  env: NodeJS.ProcessEnv = process.env,
): 'mock' | 'live' {
  const raw = (env.ASAAS_MODE ?? '').toLowerCase().trim();
  if (raw === 'mock' || raw === 'test') return 'mock';
  if (raw === 'live') return 'live';
  if (env.NODE_ENV !== 'production' && !env.ASAAS_API_KEY) {
    return 'mock';
  }
  return 'live';
}

/** Impede mock em production (paridade com RTC/AI). */
export function assertAsaasMockAllowedInEnv(
  mode: string,
  nodeEnv: string | undefined,
): void {
  if (mode === 'mock' && nodeEnv === 'production') {
    throw new Error(
      'ASAAS_MODE=mock é proibido quando NODE_ENV=production',
    );
  }
}

export function createAsaasAdapter(
  env: NodeJS.ProcessEnv = process.env,
): MockAsaasBillingAdapter | HttpAsaasBillingAdapter {
  const nodeEnv = env.NODE_ENV;
  const mode = resolveAsaasMode(env);
  assertAsaasMockAllowedInEnv(mode, nodeEnv);

  if (mode === 'mock') {
    return new MockAsaasBillingAdapter();
  }
  if (!env.ASAAS_API_KEY) {
    throw new Error(
      'ASAAS_API_KEY é obrigatório em production (e quando ASAAS_MODE=live)',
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
