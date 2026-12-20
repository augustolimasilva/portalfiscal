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
import type { PlatformAuthContext } from '../auth/auth.types';
import { TokenService } from '../auth/token.service';
import type { AuthedRequest } from '../decorators/current-user.decorator';
import { ApiException } from '../errors/api.exception';

@Injectable()
export class PlatformAuthGuard implements CanActivate {
  constructor(private readonly tokens: TokenService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthedRequest>();

    const bearer = this.extractBearer(request.headers.authorization);
    const platformCookie = request.cookies?.[PLATFORM_ACCESS_COOKIE];
    const tenantCookie = request.cookies?.[TENANT_ACCESS_COOKIE];

    const raw = platformCookie ?? bearer;
    if (!raw) {
      if (tenantCookie) {
        throw ApiException.forbidden(
          'Token de escritório não é válido no backoffice',
          ErrorCodes.AUTH_CROSS_REALM,
        );
      }
      throw ApiException.unauthorized('Sessão de plataforma ausente');
    }

    if (this.isTenantAccessToken(raw)) {
      throw ApiException.forbidden(
        'Token de escritório não é válido no backoffice',
        ErrorCodes.AUTH_CROSS_REALM,
      );
    }

    let claims;
    try {
      claims = this.tokens.verifyPlatformAccess(raw);
    } catch {
      throw ApiException.unauthorized('Sessão de plataforma inválida');
    }

    if (!claims.totpVerified) {
      throw ApiException.forbidden(
        '2FA TOTP obrigatório para acessar o backoffice',
        ErrorCodes.AUTH_TOTP_REQUIRED,
      );
    }

    const user: PlatformAuthContext = {
      realm: 'platform',
      userId: claims.sub,
      role: claims.role,
      email: claims.email,
      totpVerified: true,
    };
    request.user = user;
    return true;
  }

  private isTenantAccessToken(token: string): boolean {
    try {
      this.tokens.verifyTenantAccess(token);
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
