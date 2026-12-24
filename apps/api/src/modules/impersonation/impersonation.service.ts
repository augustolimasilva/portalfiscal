import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';
import type { StartImpersonationRequest } from '@saas-fiscal/shared';

import type { PlatformAuthContext } from '../../common/auth/auth.types';
import { ApiException } from '../../common/errors/api.exception';
import { PlatformPrismaService } from '../../common/prisma/platform-prisma.service';
import { AuditLogService } from '../audit-log/audit-log.service';

const IMPERSONATION_TTL_MS = 30 * 60 * 1000;

@Injectable()
export class ImpersonationService {
  constructor(
    private readonly platformPrisma: PlatformPrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async start(
    user: PlatformAuthContext,
    tenantId: string,
    input: StartImpersonationRequest,
    meta: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    if (
      user.role !== 'PLATFORM_SUPER_ADMIN' &&
      user.role !== 'PLATFORM_SUPPORT'
    ) {
      throw ApiException.forbidden(
        'Apenas SUPER_ADMIN ou SUPPORT podem impersonar',
        ErrorCodes.IMPERSONATION_FORBIDDEN,
      );
    }

    const tenant = await this.platformPrisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, name: true, slug: true },
    });
    if (!tenant) {
      throw new ApiException(
        ErrorCodes.TENANT_NOT_FOUND,
        'Escritório não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }

    // Encerra sessão anterior ainda ativa do mesmo agente
    const previousSessions =
      await this.platformPrisma.supportImpersonation.findMany({
        where: {
          platformUserId: user.userId,
          endedAt: null,
          expiresAt: { gt: new Date() },
        },
      });

    if (previousSessions.length > 0) {
      const endedAt = new Date();
      await this.platformPrisma.supportImpersonation.updateMany({
        where: {
          id: { in: previousSessions.map((row) => row.id) },
        },
        data: { endedAt },
      });

      for (const previous of previousSessions) {
        await this.auditLog.append({
          actorType: 'PLATFORM_USER',
          actorId: user.userId,
          tenantId: previous.tenantId,
          action: 'IMPERSONATION_ENDED',
          targetType: 'support_impersonation',
          targetId: previous.id,
          payloadJson: {
            endedAt: endedAt.toISOString(),
            reason: 'replaced_by_new_session',
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
          usePlatformClient: true,
        });
      }
    }

    const expiresAt = new Date(Date.now() + IMPERSONATION_TTL_MS);
    const mode = input.mode ?? 'READ_ONLY';
    if (mode !== 'READ_ONLY' && mode !== 'DIAGNOSTIC_RETRY') {
      throw new ApiException(
        ErrorCodes.IMPERSONATION_FORBIDDEN,
        'Modo de impersonação inválido',
        HttpStatus.BAD_REQUEST,
      );
    }

    const session = await this.platformPrisma.supportImpersonation.create({
      data: {
        platformUserId: user.userId,
        tenantId,
        reason: input.reason,
        mode,
        expiresAt,
        ipAddress: meta.ipAddress,
      },
      include: {
        platformUser: { select: { name: true } },
        tenant: { select: { name: true, slug: true } },
      },
    });

    await this.auditLog.append({
      actorType: 'PLATFORM_USER',
      actorId: user.userId,
      tenantId,
      action: 'IMPERSONATION_STARTED',
      targetType: 'support_impersonation',
      targetId: session.id,
      payloadJson: {
        reason: input.reason,
        mode,
        expiresAt: expiresAt.toISOString(),
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      usePlatformClient: true,
    });

    return {
      id: session.id,
      tenantId: session.tenantId,
      tenantName: session.tenant.name,
      mode: session.mode,
      reason: session.reason,
      startedAt: session.startedAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      platformUserName: session.platformUser.name,
    };
  }

  async end(
    user: PlatformAuthContext,
    meta: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    if (
      user.role !== 'PLATFORM_SUPER_ADMIN' &&
      user.role !== 'PLATFORM_SUPPORT'
    ) {
      throw ApiException.forbidden(
        'Apenas SUPER_ADMIN ou SUPPORT podem encerrar impersonação',
        ErrorCodes.IMPERSONATION_FORBIDDEN,
      );
    }

    const active = await this.platformPrisma.supportImpersonation.findFirst({
      where: {
        platformUserId: user.userId,
        endedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { startedAt: 'desc' },
    });

    if (!active) {
      throw new ApiException(
        ErrorCodes.IMPERSONATION_NOT_ACTIVE,
        'Nenhuma impersonação ativa',
        HttpStatus.BAD_REQUEST,
      );
    }

    const ended = await this.platformPrisma.supportImpersonation.update({
      where: { id: active.id },
      data: { endedAt: new Date() },
    });

    await this.auditLog.append({
      actorType: 'PLATFORM_USER',
      actorId: user.userId,
      tenantId: ended.tenantId,
      action: 'IMPERSONATION_ENDED',
      targetType: 'support_impersonation',
      targetId: ended.id,
      payloadJson: { endedAt: ended.endedAt?.toISOString() },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      usePlatformClient: true,
    });

    return { ok: true, id: ended.id };
  }
}
