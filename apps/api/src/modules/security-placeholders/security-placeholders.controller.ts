import { Controller, Get, Post, UseGuards } from '@nestjs/common';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';

/**
 * Placeholders de Webhooks (#68, Sprint 6).
 * Gestão de API Keys moveu-se para ApiKeysModule (#67).
 */
@Controller()
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class SecurityPlaceholdersController {
  private asTenant(user: TenantAuthContext): void {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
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
