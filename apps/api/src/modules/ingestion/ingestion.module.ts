import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { BillingModule } from '../billing/billing.module';
import { FiscalEngineModule } from '../fiscal-engine/fiscal-engine.module';
import { BatchProgressService } from './batch-progress.service';
import { BatchesController } from './batches.controller';
import { IngestionService } from './ingestion.service';
import { RtcAuditProcessor } from './rtc-audit.processor';
import { StorageService } from './storage.service';
import { XmlIngestProcessor } from './xml-ingest.processor';

@Module({
  imports: [
    BillingModule,
    FiscalEngineModule,
    BullModule.registerQueue(
      {
        name: 'xml-ingest',
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      },
      {
        name: 'rtc-audit',
        defaultJobOptions: {
          attempts: 4,
          backoff: { type: 'exponential', delay: 3_000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      },
    ),
  ],
  controllers: [BatchesController],
  providers: [
    StorageService,
    BatchProgressService,
    IngestionService,
    XmlIngestProcessor,
    RtcAuditProcessor,
  ],
  exports: [IngestionService, StorageService, BatchProgressService],
})
export class IngestionModule {}
