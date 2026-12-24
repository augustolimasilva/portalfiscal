import { BullModule } from '@nestjs/bullmq';
import { Module, forwardRef } from '@nestjs/common';

import { AiCopilotModule } from '../ai-copilot/ai-copilot.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { IngestionModule } from '../ingestion/ingestion.module';
import { ReportPdfProcessor } from './report-pdf.processor';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [
    AuditLogModule,
    IngestionModule,
    forwardRef(() => AiCopilotModule),
    BullModule.registerQueue({
      name: 'report-pdf',
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    }),
  ],
  controllers: [ReportsController],
  providers: [ReportsService, ReportPdfProcessor],
  exports: [ReportsService],
})
export class ReportsModule {}
