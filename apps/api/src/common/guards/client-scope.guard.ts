import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../auth/auth.types';
import type { AuthedRequest } from '../decorators/current-user.decorator';
import { ApiException } from '../errors/api.exception';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Restringe FISCAL_ANALYST aos CNPJs em client_assignments,
 * salvo quando tenant.openQueueEnabled === true.
 */
@Injectable()
export class ClientScopeGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const user = request.user;

    if (!user || user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }

    if (user.role !== 'FISCAL_ANALYST') {
      return true;
    }

    const clientId = this.resolveClientId(request);
    if (!clientId) {
      // Sem clientId na rota: listagens aplicam o filtro no service.
      return true;
    }

    const allowed = await this.isAssigned(user, clientId);
    if (!allowed) {
      throw ApiException.forbidden(
        'Cliente fora da carteira atribuída ao analista',
        ErrorCodes.CLIENT_NOT_ASSIGNED,
      );
    }

    return true;
  }

  async isAssigned(
    user: TenantAuthContext,
    clientId: string,
  ): Promise<boolean> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        select: { openQueueEnabled: true },
      });

      if (tenant?.openQueueEnabled) {
        const client = await tx.client.findFirst({
          where: { id: clientId, tenantId: user.tenantId },
          select: { id: true },
        });
        return Boolean(client);
      }

      const assignment = await tx.clientAssignment.findFirst({
        where: {
          tenantId: user.tenantId,
          clientId,
          userId: user.userId,
        },
        select: { id: true },
      });
      return Boolean(assignment);
    });
  }

  private resolveClientId(request: AuthedRequest): string | undefined {
    const params = request.params as Record<string, string | undefined>;
    const query = request.query as Record<string, string | undefined>;
    const body =
      typeof request.body === 'object' && request.body !== null
        ? (request.body as Record<string, unknown>)
        : {};

    return (
      params.id ??
      params.clientId ??
      query.clientId ??
      (typeof body.clientId === 'string' ? body.clientId : undefined)
    );
  }
}
