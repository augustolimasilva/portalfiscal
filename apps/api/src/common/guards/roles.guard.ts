import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCodes } from '@saas-fiscal/shared';

import type { PlatformRole, TenantRole } from '../auth/auth.types';
import type { AuthedRequest } from '../decorators/current-user.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { ApiException } from '../errors/api.exception';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<
      Array<TenantRole | PlatformRole> | undefined
    >(ROLES_KEY, [context.getHandler(), context.getClass()]);

    if (!roles || roles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const user = request.user;
    if (!user) {
      throw ApiException.unauthorized();
    }

    if (!roles.includes(user.role)) {
      throw ApiException.forbidden(
        'Seu perfil não tem permissão para esta ação',
        ErrorCodes.AUTH_FORBIDDEN,
      );
    }

    return true;
  }
}
