import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { ApiKeysModule } from '../api-keys/api-keys.module';
import { AiCopilotModule } from '../ai-copilot/ai-copilot.module';
import { AuditModule } from '../audit/audit.module';
import { BillingModule } from '../billing/billing.module';
import { FiscalEngineModule } from '../fiscal-engine/fiscal-engine.module';
import { IngestionModule } from '../ingestion/ingestion.module';
import { ApiKeyRateLimitService } from './api-key-rate-limit.service';
import { ApiKeyGuard } from './guards/api-key.guard';
import { IdempotencyService } from './idempotency.service';
import { IdempotencyInterceptor } from './interceptors/idempotency.interceptor';
import { PublicApiController } from './public-api.controller';
import { PublicApiService } from './public-api.service';

@Module({
  imports: [
    ApiKeysModule,
    BillingModule,
    FiscalEngineModule,
    IngestionModule,
    AiCopilotModule,
    AuditModule,
    BullModule.registerQueue({ name: 'xml-ingest' }),
  ],
  controllers: [PublicApiController],
  providers: [
    PublicApiService,
    ApiKeyGuard,
    ApiKeyRateLimitService,
    IdempotencyService,
    IdempotencyInterceptor,
  ],
  exports: [PublicApiService, IdempotencyService, ApiKeyRateLimitService],
})
export class PublicApiModule {}
