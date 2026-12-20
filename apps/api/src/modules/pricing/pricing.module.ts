import { Module } from '@nestjs/common';

import { FiscalEngineModule } from '../fiscal-engine/fiscal-engine.module';
import { PricingController } from './pricing.controller';
import { PricingService } from './pricing.service';

@Module({
  imports: [FiscalEngineModule],
  controllers: [PricingController],
  providers: [PricingService],
  exports: [PricingService],
})
export class PricingModule {}
