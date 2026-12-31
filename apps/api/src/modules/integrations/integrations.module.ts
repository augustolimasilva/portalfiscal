import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { CryptoModule } from '../../common/crypto/crypto.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { BillingModule } from '../billing/billing.module';
import { CaptureAdapterRegistry } from '../ingestion/adapters/capture-adapter.registry';
import { IngestionModule } from '../ingestion/ingestion.module';
import { CaptureSyncProcessor } from './capture-sync.processor';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';

@Module({
  imports: [
    CryptoModule,
    AuditLogModule,
    BillingModule,
    IngestionModule,
    BullModule.registerQueue(
      {
        name: 'capture-sync',
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      },
      {
        name: 'xml-ingest',
      },
    ),
  ],
  controllers: [IntegrationsController],
  providers: [
    IntegrationsService,
    CaptureSyncProcessor,
    CaptureAdapterRegistry,
  ],
  exports: [IntegrationsService, CaptureAdapterRegistry],
})
export class IntegrationsModule {}
