import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCodes, type ApiKeyScope } from '@saas-fiscal/shared';
import type { Request, Response } from 'express';

import {
  resolveTenantAccess,
  type TenantAccessLevel,
} from '../../../common/access/tenant-access.policy';
import { ApiException } from '../../../common/errors/api.exception';
import { PrismaService } from '../../../common/prisma/prisma.service';
import {
  hashApiKey,
  isWellFormedApiKey,
} from '../../api-keys/api-key-crypto';
import { ApiKeysService } from '../../api-keys/api-keys.service';
import { ApiKeyRateLimitService } from '../api-key-rate-limit.service';
import type {
  ApiKeyAuthContext,
  ApiKeyLookupRow,
} from '../api-key.types';
import { API_KEY_SCOPE_KEY } from '../decorators/require-api-key-scope.decorator';

export type ApiKeyAuthedRequest = Request & {
  apiKeyAuth?: ApiKeyAuthContext;
  tenantAccessLevel?: TenantAccessLevel;
};

/**
 * Ordem (arquitetura 7.1):
 * 1. Formato X-API-Key → 401
 * 2. Lookup hash → 401 se ausente/revogada
 * 3. Rate limit → 429
 * 4. Status do tenant
 * 5. Escopo da rota → 403
 * 6. last_used_at (throttled)
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    private readonly rateLimit: ApiKeyRateLimitService,
    private readonly apiKeys: ApiKeysService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ApiKeyAuthedRequest>();
    const response = context.switchToHttp().getResponse<Response>();

    const header = request.headers['x-api-key'];
    const rawKey = Array.isArray(header) ? header[0] : header;
    if (!rawKey || !isWellFormedApiKey(rawKey)) {
      throw ApiException.unauthorized('API Key inválida ou ausente');
    }

    const keyHash = hashApiKey(rawKey);
    const rows = await this.prisma.$queryRaw<ApiKeyLookupRow[]>`
      SELECT id, tenant_id, scopes, rate_limit_rpm, revoked_at
      FROM auth_lookup_api_key_by_hash(${keyHash})
    `;
    const row = rows[0];
    if (!row || row.revoked_at != null) {
      throw ApiException.unauthorized('API Key inválida ou revogada');
    }

    const rl = await this.rateLimit.consume(row.id, row.rate_limit_rpm);
    response.setHeader('X-RateLimit-Limit', String(rl.limit));
    response.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    response.setHeader('X-RateLimit-Reset', String(rl.resetSeconds));
    if (!rl.allowed) {
      response.setHeader('Retry-After', String(rl.resetSeconds));
      throw new ApiException(
        'RATE_LIMIT_EXCEEDED',
        'Limite de requisições por minuto excedido',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const access = await this.loadAccessLevel(row.tenant_id);
    request.tenantAccessLevel = access;
    this.assertTenantAccess(access, request.method, request.path ?? request.url);

    const requiredScope = this.reflector.getAllAndOverride<
      ApiKeyScope | undefined
    >(API_KEY_SCOPE_KEY, [context.getHandler(), context.getClass()]);
    const scopes = (row.scopes ?? []).filter(isApiKeyScope);
    if (requiredScope && !scopes.includes(requiredScope)) {
      throw ApiException.forbidden(
        'Escopo insuficiente para esta operação',
        ErrorCodes.AUTH_FORBIDDEN,
      );
    }

    request.apiKeyAuth = {
      apiKeyId: row.id,
      tenantId: row.tenant_id,
      scopes,
      rateLimitRpm: row.rate_limit_rpm,
    };

    // Fire-and-forget: não bloqueia a resposta.
    void this.apiKeys.touchLastUsed(row.tenant_id, row.id);

    return true;
  }

  private assertTenantAccess(
    access: TenantAccessLevel,
    method: string,
    path: string,
  ): void {
    const normalized = path.toLowerCase();
    const upper = method.toUpperCase();

    if (access === 'FULL') {
      return;
    }

    if (access === 'BLOCKED') {
      throw new ApiException(
        ErrorCodes.TENANT_ACCESS_DENIED,
        'Este escritório está suspenso ou cancelado',
        403,
      );
    }

    // READ_ONLY: GET OK; audits/xml OK; batches e classify → TENANT_PAST_DUE
    if (upper === 'GET') {
      return;
    }
    if (
      upper === 'POST' &&
      /(\/api)?\/v1\/audits\/xml\/?(\?|$)/.test(normalized)
    ) {
      return;
    }
    throw new ApiException(
      ErrorCodes.TENANT_PAST_DUE,
      'Escritório em atraso ou trial expirado: apenas leitura e auditoria síncrona',
      403,
    );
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

function isApiKeyScope(value: string): value is ApiKeyScope {
  return (
    value === 'audits:write' ||
    value === 'audits:read' ||
    value === 'classify:write'
  );
}
