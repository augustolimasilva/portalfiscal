import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { BillingModule } from '../billing/billing.module';
import { IngestionModule } from '../ingestion/ingestion.module';
import { AdminAuditService } from './admin-audit.service';
import { AdminBatchesService } from './admin-batches.service';
import { AdminCrmController } from './admin-crm.controller';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminEstablishmentsService } from './admin-establishments.service';
import { AdminPlansService } from './admin-plans.service';
import { AdminTenantsService } from './admin-tenants.service';

@Module({
  imports: [
    BillingModule,
    IngestionModule,
    BullModule.registerQueue(
      { name: 'xml-ingest' },
      { name: 'rtc-audit' },
      { name: 'report-pdf' },
      { name: 'whatsapp-send' },
      { name: 'ai-classify' },
      { name: 'capture-sync' },
      { name: 'billing-webhook' },
    ),
  ],
  controllers: [AdminCrmController],
  providers: [
    AdminDashboardService,
    AdminTenantsService,
    AdminPlansService,
    AdminEstablishmentsService,
    AdminBatchesService,
    AdminAuditService,
  ],
})
export class AdminCrmModule {}
