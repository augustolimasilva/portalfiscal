import { Injectable } from '@nestjs/common';
import type { Prisma } from '@saas-fiscal/database';
import type { AdminAuditLogsQuery } from '@saas-fiscal/shared';

import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { sanitizeAuditPayload } from './admin-audit-sanitize';

@Injectable()
export class AdminAuditService {
  constructor(private readonly platformPrisma: PlatformPrismaService) {}

  async list(query: AdminAuditLogsQuery) {
    const where: Prisma.AuditLogWhereInput = {
      ...(query.tenantId ? { tenantId: query.tenantId } : {}),
      ...(query.actorType ? { actorType: query.actorType } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.platformPrisma.auditLog.count({ where }),
      this.platformPrisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      data: rows.map((row) => ({
        id: row.id,
        actorType: row.actorType,
        actorId: row.actorId,
        tenantId: row.tenantId,
        action: row.action,
        targetType: row.targetType,
        targetId: row.targetId,
        payloadJson: sanitizeAuditPayload(row.payloadJson),
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
      })),
      meta: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      },
    };
  }
}
