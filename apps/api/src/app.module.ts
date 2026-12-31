import { BullModule } from '@nestjs/bullmq';
import {
  MiddlewareConsumer,
  Module,
  NestModule,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';

import { AuthCommonModule } from './common/auth/auth-common.module';
import { CorrelationIdMiddleware } from './common/correlation-id.middleware';
import { CryptoModule } from './common/crypto/crypto.module';
import { ApiExceptionFilter } from './common/errors/api-exception.filter';
import { HealthController } from './common/health.controller';
import { HTTP_LOG_REDACT_PATHS } from './common/logging/http-log-redact-paths';
import { PrismaModule } from './common/prisma/prisma.module';
import { AdminCrmModule } from './modules/admin-crm/admin-crm.module';
import { AiCopilotModule } from './modules/ai-copilot/ai-copilot.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuditLogModule } from './modules/audit-log/audit-log.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { ClientsModule } from './modules/clients/clients.module';
import { FiscalEngineModule } from './modules/fiscal-engine/fiscal-engine.module';
import { ImpersonationModule } from './modules/impersonation/impersonation.module';
import { IngestionModule } from './modules/ingestion/ingestion.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { ReconciliationsModule } from './modules/reconciliations/reconciliations.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { PublicApiModule } from './modules/public-api/public-api.module';
import { SecurityPlaceholdersModule } from './modules/security-placeholders/security-placeholders.module';
import { SimplesSimModule } from './modules/simples-sim/simples-sim.module';
import { TenantsModule } from './modules/tenants/tenants.module';

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        genReqId: (req, res) => {
          const header = req.headers['x-correlation-id'];
          const correlationId =
            typeof header === 'string' && header.length > 0
              ? header
              : randomUUID();
          res.setHeader('x-correlation-id', correlationId);
          return correlationId;
        },
        customProps: (req) => ({
          correlationId: req.id,
        }),
        transport:
          process.env.NODE_ENV === 'production'
            ? undefined
            : {
                target: 'pino-pretty',
                options: {
                  singleLine: true,
                  colorize: true,
                },
              },
        redact: {
          paths: [...HTTP_LOG_REDACT_PATHS],
          remove: true,
        },
      },
    }),
    BullModule.forRoot({
      connection: {
        url: process.env.REDIS_URL ?? 'redis://localhost:6379',
      },
    }),
    PrismaModule,
    CryptoModule,
    AuthCommonModule,
    AuditLogModule,
    FiscalEngineModule,
    AiCopilotModule,
    IngestionModule,
    AuditModule,
    AuthModule,
    BillingModule,
    TenantsModule,
    ClientsModule,
    ImpersonationModule,
    AdminCrmModule,
    PricingModule,
    SimplesSimModule,
    ReconciliationsModule,
    ReportsModule,
    IntegrationsModule,
    NotificationsModule,
    ApiKeysModule,
    PublicApiModule,
    SecurityPlaceholdersModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_FILTER,
      useClass: ApiExceptionFilter,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('{*path}');
  }
}
