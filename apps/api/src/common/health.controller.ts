import { Controller, Get, Logger, Req } from '@nestjs/common';

import type { RequestWithCorrelation } from './correlation-id.middleware';

@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  @Get()
  getHealth(@Req() req: RequestWithCorrelation): {
    status: 'ok';
    correlationId: string;
  } {
    const correlationId =
      req.correlationId ??
      (typeof req.id === 'string' ? req.id : 'unknown');

    this.logger.log({ correlationId }, 'healthcheck');

    return {
      status: 'ok',
      correlationId,
    };
  }
}
