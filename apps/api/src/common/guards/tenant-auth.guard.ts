import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { ErrorCodes } from '@saas-fiscal/shared';

import {
  PLATFORM_ACCESS_COOKIE,
  TENANT_ACCESS_COOKIE,
} from '../auth/auth-cookies';
import type {
  ImpersonationMode,
  TenantAuthContext,
} from '../auth/auth.types';
import { TokenService } from '../auth/token.service';
import type { AuthedRequest } from '../decorators/current-user.decorator';
import { ApiException } from '../errors/api.exception';
import { PlatformPrismaService } from '../prisma/platform-prisma.service';

const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

@Injectable()
export class TenantAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: TokenService,
    private readonly platformPrisma: PlatformPrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const method = request.method.toUpperCase();
    const path = request.path ?? request.url ?? '';

    const tenantRaw =
      request.cookies?.[TENANT_ACCESS_COOKIE] ??
      this.extractBearer(request.headers.authorization);
    const platformRaw = request.cookies?.[PLATFORM_ACCESS_COOKIE];

    if (tenantRaw) {
      // Rejeita token de plataforma apresentado como bearer de escritório
      if (this.isPlatformAccessToken(tenantRaw)) {
        throw ApiException.forbidden(
          'Token de plataforma não é válido nas rotas do escritório sem impersonação',
          ErrorCodes.AUTH_CROSS_REALM,
        );
      }

      let claims;
      try {
        claims = this.tokens.verifyTenantAccess(tenantRaw);
      } catch {
        throw ApiException.unauthorized('Sessão de escritório inválida');
      }

      if (claims.impersonationId) {
        const impersonation = await this.loadActiveImpersonation(
          claims.impersonationId,
        );
        request.user = this.toImpersonatedContext(impersonation, claims.email);
        this.enforceReadOnly(method, path, impersonation.mode);
        return true;
      }

      request.user = {
        realm: 'tenant',
        userId: claims.sub,
        tenantId: claims.tenantId,
        role: claims.role,
        email: claims.email,
      };
      return true;
    }

    // Sem cookie/token de escritório: tenta impersonação via sessão de plataforma
    if (platformRaw) {
      let platformClaims;
      try {
        platformClaims = this.tokens.verifyPlatformAccess(platformRaw);
      } catch {
        throw ApiException.unauthorized('Sessão inválida');
      }

      if (!platformClaims.totpVerified) {
        throw ApiException.forbidden(
          '2FA TOTP obrigatório',
          ErrorCodes.AUTH_TOTP_REQUIRED,
        );
      }

      const active = await this.platformPrisma.supportImpersonation.findFirst({
        where: {
          platformUserId: platformClaims.sub,
          endedAt: null,
          expiresAt: { gt: new Date() },
        },
        include: { platformUser: true },
        orderBy: { startedAt: 'desc' },
      });

      if (!active) {
        throw ApiException.forbidden(
          'Token de plataforma não é válido nas rotas do escritório sem impersonação',
          ErrorCodes.AUTH_CROSS_REALM,
        );
      }

      request.user = this.toImpersonatedContext(active, platformClaims.email);
      this.enforceReadOnly(method, path, active.mode);
      return true;
    }

    throw ApiException.unauthorized('Sessão de escritório ausente');
  }

  private enforceReadOnly(
    method: string,
    path: string,
    mode: ImpersonationMode,
  ): void {
    const normalized = path.toLowerCase();
    const isSecretRoute =
      normalized.includes('/api-keys') ||
      normalized.includes('/webhooks') ||
      normalized.includes('/integrations') ||
      normalized.includes('/billing') ||
      normalized.includes('/credentials') ||
      normalized.includes('/credenciais');

    // Billing/segredos são bloqueados em QUALQUER modo de impersonação.
    // Exceção: retry diagnóstico de captura (sem ler credentialsEnc na resposta).
    const isDiagnosticCaptureRetry =
      mode === 'DIAGNOSTIC_RETRY' &&
      method === 'POST' &&
      /^\/api\/integrations\/capture-jobs\/[^/]+\/retry\/?$/i.test(normalized);

    if (isSecretRoute && !isDiagnosticCaptureRetry) {
      throw ApiException.forbidden(
        'Impersonação bloqueia billing e leitura de segredos/API keys',
        ErrorCodes.IMPERSONATION_READ_ONLY,
      );
    }

    if (mode === 'DIAGNOSTIC_RETRY') {
      if (WRITE_METHODS.has(method) && !isDiagnosticCaptureRetry) {
        throw ApiException.forbidden(
          'DIAGNOSTIC_RETRY libera apenas reprocessamento diagnóstico de captura',
          ErrorCodes.IMPERSONATION_READ_ONLY,
        );
      }
      return;
    }

    if (mode !== 'READ_ONLY') {
      throw ApiException.forbidden(
        'Modo de impersonação não permitido',
        ErrorCodes.IMPERSONATION_FORBIDDEN,
      );
    }

    if (WRITE_METHODS.has(method)) {
      throw ApiException.forbidden(
        'Impersonação READ_ONLY bloqueia operações de escrita',
        ErrorCodes.IMPERSONATION_READ_ONLY,
      );
    }
  }

  private toImpersonatedContext(
    impersonation: {
      id: string;
      tenantId: string;
      mode: ImpersonationMode;
      reason: string;
      expiresAt: Date;
      platformUserId: string;
      platformUser: { name: string };
    },
    email: string,
  ): TenantAuthContext {
    return {
      realm: 'tenant',
      userId: impersonation.platformUserId,
      tenantId: impersonation.tenantId,
      role: 'TENANT_OWNER',
      email,
      impersonationId: impersonation.id,
      impersonationMode: impersonation.mode,
      platformUserId: impersonation.platformUserId,
      platformUserName: impersonation.platformUser.name,
      impersonationReason: impersonation.reason,
      impersonationExpiresAt: impersonation.expiresAt.toISOString(),
    };
  }

  private async loadActiveImpersonation(impersonationId: string) {
    const row = await this.platformPrisma.supportImpersonation.findUnique({
      where: { id: impersonationId },
      include: { platformUser: true },
    });

    if (
      !row ||
      row.endedAt !== null ||
      row.expiresAt.getTime() <= Date.now()
    ) {
      throw ApiException.forbidden(
        'Sessão de impersonação expirada ou encerrada',
        ErrorCodes.IMPERSONATION_NOT_ACTIVE,
      );
    }

    return row;
  }

  private isPlatformAccessToken(token: string): boolean {
    try {
      this.tokens.verifyPlatformAccess(token);
      return true;
    } catch {
      return false;
    }
  }

  private extractBearer(header: string | undefined): string | undefined {
    if (!header) return undefined;
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) return undefined;
    return token;
  }
}
