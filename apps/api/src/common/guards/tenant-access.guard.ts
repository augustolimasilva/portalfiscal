import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCodes } from '@saas-fiscal/shared';

import {
  isLogoutPath,
  isOwnerBlockedExceptionPath,
  isOwnerBillingExceptionPath,
  isOwnerRevokeApiKeyPath,
  resolveTenantAccess,
  type TenantAccessLevel,
} from '../access/tenant-access.policy';
import type { TenantAuthContext, TenantRole } from '../auth/auth.types';
import {
  TENANT_ACCESS_KEY,
  type TenantAccessMeta,
} from '../decorators/tenant-access.decorator';
import type { AuthedRequest } from '../decorators/current-user.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { ApiException } from '../errors/api.exception';
import { PrismaService } from '../prisma/prisma.service';

const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

@Injectable()
export class TenantAccessGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const user = request.user;
    if (!user || user.realm !== 'tenant') {
      return true;
    }

    const method = request.method.toUpperCase();
    const path = request.path ?? request.url ?? '';
    const meta =
      this.reflector.getAllAndOverride<TenantAccessMeta | undefined>(
        TENANT_ACCESS_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? {};

    // O2: logout sempre permitido, para qualquer papel e status.
    if (isLogoutPath(method, path)) {
      return true;
    }

    const isBilling =
      meta.billing === true || isOwnerBillingExceptionPath(path);
    const ownerRevoke =
      meta.ownerRevoke === true || isOwnerRevokeApiKeyPath(method, path);
    const roles =
      this.reflector.getAllAndOverride<TenantRole[] | undefined>(ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    // Exceção: em rotas de billing, papel antes do status (CA-69.2).
    if (isBilling && roles.length > 0 && !roles.includes(user.role)) {
      throw ApiException.forbidden(
        'Seu perfil não tem permissão para esta ação',
        ErrorCodes.AUTH_FORBIDDEN,
      );
    }

    // O3 / CA-69.27: em revoke de API Key, papel antes do status.
    if (ownerRevoke && user.role !== 'TENANT_OWNER') {
      throw ApiException.forbidden(
        'Seu perfil não tem permissão para esta ação',
        ErrorCodes.AUTH_FORBIDDEN,
      );
    }

    const access = await this.loadAccessLevel(user.tenantId);
    (request as AuthedRequest & { tenantAccessLevel?: TenantAccessLevel }).tenantAccessLevel =
      access;

    if (access === 'FULL') {
      return true;
    }

    if (access === 'BLOCKED') {
      // Arquiteto #70 item 5: sessão impersonada lê portal de tenant suspenso/cancelado.
      if (user.impersonationId) {
        const isRead = method === 'GET' || method === 'HEAD';
        if (isRead) {
          return true;
        }
        // DIAGNOSTIC_RETRY já liberado pelo TenantAuthGuard para retry de captura;
        // escritas de negócio continuam bloqueadas aqui.
        throw new ApiException(
          ErrorCodes.TENANT_ACCESS_DENIED,
          'Este escritório está suspenso ou cancelado',
          403,
        );
      }
      if (
        user.role === 'TENANT_OWNER' &&
        isOwnerBlockedExceptionPath(method, path)
      ) {
        return true;
      }
      throw new ApiException(
        ErrorCodes.TENANT_ACCESS_DENIED,
        'Este escritório está suspenso ou cancelado',
        403,
      );
    }

    // READ_ONLY (PAST_DUE / trial expirado)
    const isWrite =
      meta.write === true ||
      (meta.read !== true && WRITE_METHODS.has(method));

    if (isBilling) {
      return true;
    }

    if (ownerRevoke && user.role === 'TENANT_OWNER') {
      return true;
    }

    if (
      user.role === 'TENANT_OWNER' &&
      isOwnerBlockedExceptionPath(method, path)
    ) {
      return true;
    }

    if (isWrite) {
      throw new ApiException(
        ErrorCodes.TENANT_PAST_DUE,
        'Escritório em atraso ou trial expirado: apenas leitura e regularização',
        403,
      );
    }

    return true;
  }

  private async loadAccessLevel(tenantId: string): Promise<TenantAccessLevel> {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true, trialEndsAt: true },
      });
      if (!tenant) {
        throw new ApiException(
          ErrorCodes.TENANT_NOT_FOUND,
          'Escritório não encontrado',
          404,
        );
      }
      const latestSub = await tx.subscription.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        select: { currentPeriodEnd: true },
      });
      return resolveTenantAccess({
        status: tenant.status,
        trialEndsAt: tenant.trialEndsAt,
        canceledPeriodEnd: latestSub?.currentPeriodEnd ?? null,
      });
    });
  }
}
