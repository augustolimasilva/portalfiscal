import { Module } from '@nestjs/common';

import { FiscalEngineModule } from '../fiscal-engine/fiscal-engine.module';
import { SimplesSimController } from './simples-sim.controller';
import { SimplesSimService } from './simples-sim.service';

@Module({
  imports: [FiscalEngineModule],
  controllers: [SimplesSimController],
  providers: [SimplesSimService],
  exports: [SimplesSimService],
})
export class SimplesSimModule {}
