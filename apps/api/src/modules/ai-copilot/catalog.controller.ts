import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { listCatalogQuerySchema } from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CatalogService } from './catalog.service';

@Controller('catalog')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard, ClientScopeGuard)
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Get()
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  list(
    @CurrentUser() user: TenantAuthContext,
    @Query(new ZodValidationPipe(listCatalogQuerySchema)) query: unknown,
  ) {
    return this.catalog.list(
      this.asTenant(user),
      query as Parameters<CatalogService['list']>[1],
    );
  }
}
