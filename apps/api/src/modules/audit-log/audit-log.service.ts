import { Injectable } from '@nestjs/common';
import type { Prisma } from '@saas-fiscal/database';

import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { PrismaService } from '../../common/prisma/prisma.service';

export type AuditActorType =
  | 'TENANT_USER'
  | 'PLATFORM_USER'
  | 'API_KEY'
  | 'SYSTEM';

export type AuditLogInput = {
  actorType: AuditActorType;
  actorId: string;
  tenantId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  payloadJson?: Prisma.InputJsonValue;
  ipAddress?: string | null;
  userAgent?: string | null;
  /**
   * true = grava via platform_user (BYPASSRLS).
   * Obrigatório quando tenantId é nulo ou o ator é de plataforma.
   */
  usePlatformClient?: boolean;
};

/**
 * Append-only: apenas INSERT/SELECT. Sem UPDATE/DELETE.
 */
@Injectable()
export class AuditLogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly platformPrisma: PlatformPrismaService,
  ) {}

  async append(input: AuditLogInput): Promise<void> {
    const data = {
      actorType: input.actorType,
      actorId: input.actorId,
      tenantId: input.tenantId ?? null,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      payloadJson: input.payloadJson ?? {},
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    };

    const usePlatform =
      input.usePlatformClient === true ||
      input.tenantId == null ||
      input.actorType === 'PLATFORM_USER' ||
      input.actorType === 'SYSTEM';

    if (usePlatform) {
      await this.platformPrisma.auditLog.create({ data });
      return;
    }

    const tenantId = input.tenantId;
    if (!tenantId) {
      await this.platformPrisma.auditLog.create({ data });
      return;
    }

    await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.auditLog.create({ data });
    });
  }

  async listForPlatform(input: {
    tenantId?: string;
    action?: string;
    page: number;
    pageSize: number;
  }) {
    const where = {
      ...(input.tenantId ? { tenantId: input.tenantId } : {}),
      ...(input.action ? { action: input.action } : {}),
    };

    const [total, data] = await Promise.all([
      this.platformPrisma.auditLog.count({ where }),
      this.platformPrisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
      }),
    ]);

    return {
      data,
      meta: {
        page: input.page,
        pageSize: input.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / input.pageSize)),
      },
    };
  }
}
