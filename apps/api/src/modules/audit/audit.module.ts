import { Module } from '@nestjs/common';

import { AuditLogModule } from '../audit-log/audit-log.module';
import { ParetoController } from './pareto.controller';
import { ParetoService } from './pareto.service';

@Module({
  imports: [AuditLogModule],
  controllers: [ParetoController],
  providers: [ParetoService],
  exports: [ParetoService],
})
export class AuditModule {}
