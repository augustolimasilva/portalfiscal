import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { AuditLogModule } from '../audit-log/audit-log.module';
import { FiscalCatalogSyncService } from './fiscal-catalog-sync.service';
import { FiscalEngineService } from './fiscal-engine.service';

@Module({
  imports: [ScheduleModule.forRoot(), AuditLogModule],
  providers: [FiscalEngineService, FiscalCatalogSyncService],
  exports: [FiscalEngineService, FiscalCatalogSyncService],
})
export class FiscalEngineModule {}
