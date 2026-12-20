import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaClient } from '@saas-fiscal/database';

/**
 * Client Prisma do Backoffice / plataforma.
 * Conecta exclusivamente com DATABASE_PLATFORM_URL (`platform_user` + BYPASSRLS).
 * Nunca use este client para tráfego de escritório (`/api/*` tenant).
 */
@Injectable()
export class PlatformPrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const url = process.env.DATABASE_PLATFORM_URL;
    if (!url) {
      throw new Error(
        'DATABASE_PLATFORM_URL is required for PlatformPrismaService (platform_user).',
      );
    }

    super({
      datasources: {
        db: { url },
      },
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
