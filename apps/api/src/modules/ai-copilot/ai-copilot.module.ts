import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { BillingModule } from '../billing/billing.module';
import { AiCachePlatformService } from './ai-cache-platform.service';
import { AiCopilotController } from './ai-copilot.controller';
import { AiCopilotService } from './ai-copilot.service';
import { AiCreditsService } from './ai-credits.service';
import { AiGatewayService } from './ai-gateway.service';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { AiCircuitBreaker } from './circuit-breaker';
import { RagPipelineService } from './rag/rag-pipeline.service';
import { AiClassifyWorker } from './workers/ai-classify.worker';

@Module({
  imports: [
    BillingModule,
    BullModule.registerQueue({
      name: 'ai-classify',
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2_000 },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    }),
  ],
  controllers: [CatalogController, AiCopilotController],
  providers: [
    AiCircuitBreaker,
    AiCachePlatformService,
    AiCreditsService,
    AiGatewayService,
    RagPipelineService,
    CatalogService,
    AiCopilotService,
    AiClassifyWorker,
  ],
  exports: [AiGatewayService, RagPipelineService],
})
export class AiCopilotModule {}
