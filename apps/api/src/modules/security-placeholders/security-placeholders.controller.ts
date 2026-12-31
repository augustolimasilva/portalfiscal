import { Controller, Delete, Get, Post, UseGuards } from '@nestjs/common';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantAccess } from '../../common/decorators/tenant-access.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';

/**
 * Placeholders protegidos por RBAC para rotas sensíveis ainda não implementadas
 * (API Keys / Webhooks). Garante 403 para FISCAL_ANALYST e VIEWER.
 */
@Controller()
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class SecurityPlaceholdersController {
  private asTenant(user: TenantAuthContext): void {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
  }

  @Get('api-keys')
  @Roles('TENANT_OWNER')
  listApiKeys(@CurrentUser() user: TenantAuthContext) {
    this.asTenant(user);
    return { data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } };
  }

  @Post('api-keys')
  @Roles('TENANT_OWNER')
  createApiKey(@CurrentUser() user: TenantAuthContext) {
    this.asTenant(user);
    throw ApiException.validation('Criação de API Keys ainda não disponível');
  }

  @Delete('api-keys/:id')
  @Roles('TENANT_OWNER')
  @TenantAccess({ ownerRevoke: true })
  revokeApiKey(@CurrentUser() user: TenantAuthContext) {
    this.asTenant(user);
    throw ApiException.validation('Revogação de API Keys ainda não disponível');
  }

  @Get('webhooks')
  @Roles('TENANT_OWNER')
  listWebhooks(@CurrentUser() user: TenantAuthContext) {
    this.asTenant(user);
    return { data: [] };
  }

  @Post('webhooks')
  @Roles('TENANT_OWNER')
  createWebhook(@CurrentUser() user: TenantAuthContext) {
    this.asTenant(user);
    throw ApiException.validation('Webhooks ainda não disponíveis');
  }
}
