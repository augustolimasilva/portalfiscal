import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';

export type RequestWithCorrelation = Request & {
  correlationId?: string;
  id?: string;
};

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: RequestWithCorrelation, res: Response, next: NextFunction): void {
    // Reaproveita o req.id gerado pelo Pino (genReqId) para evitar divergência.
    const fromPino =
      typeof req.id === 'string' && req.id.length > 0 ? req.id : undefined;
    const header = req.headers['x-correlation-id'];
    const fromHeader =
      typeof header === 'string' && header.length > 0 ? header : undefined;

    const correlationId = fromPino ?? fromHeader ?? randomUUID();

    req.correlationId = correlationId;
    res.setHeader('x-correlation-id', correlationId);
    next();
  }
}
