import { Module } from '@nestjs/common';

import { AuditLogModule } from '../audit-log/audit-log.module';
import { FiscalEngineModule } from '../fiscal-engine/fiscal-engine.module';
import { ParetoController } from './pareto.controller';
import { ParetoService } from './pareto.service';

@Module({
  imports: [FiscalEngineModule, AuditLogModule],
  controllers: [ParetoController],
  providers: [ParetoService],
  exports: [ParetoService],
})
export class AuditModule {}
