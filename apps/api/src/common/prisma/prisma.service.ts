import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  PrismaClient,
  createRlsPrismaClient,
  withTenantTransaction,
  type RlsContext,
} from '@saas-fiscal/database';
import type { Prisma } from '@saas-fiscal/database';

type RlsPrismaClient = ReturnType<typeof createRlsPrismaClient>;

/**
 * Conecta exclusivamente com DATABASE_URL (app_user, sem BYPASSRLS).
 * Migrations usam DATABASE_MIGRATION_URL; Backoffice usa PlatformPrismaService.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Cria um client com contexto RLS.
   * O tenantId deve vir do JWT autenticado / sessão de impersonação —
   * nunca de body, query ou header arbitrário do cliente.
   */
  withRls(ctx: RlsContext): RlsPrismaClient {
    return createRlsPrismaClient(this, ctx);
  }

  withTenant<T>(
    tenantId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return withTenantTransaction(this, tenantId, fn);
  }
}
