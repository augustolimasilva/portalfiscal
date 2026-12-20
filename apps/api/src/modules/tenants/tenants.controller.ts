import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  inviteTenantUserRequestSchema,
  updateTenantSettingsRequestSchema,
} from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import {
  CurrentUser,
  type AuthedRequest,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import {
  getRequestIp,
  getUserAgent,
} from '../../common/http/request-meta';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { TenantsService } from './tenants.service';

@Controller('tenants')
@UseGuards(TenantAuthGuard, RolesGuard)
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Get('overview')
  @Roles('TENANT_OWNER')
  overview(@CurrentUser() user: TenantAuthContext) {
    return this.tenants.overview(this.asTenant(user));
  }

  @Get('users')
  @Roles('TENANT_OWNER')
  listUsers(@CurrentUser() user: TenantAuthContext) {
    return this.tenants.listUsers(this.asTenant(user));
  }

  @Post('users/invite')
  @Roles('TENANT_OWNER')
  invite(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(inviteTenantUserRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.tenants.inviteUser(
      this.asTenant(user),
      body as Parameters<TenantsService['inviteUser']>[1],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }

  @Patch('settings')
  @Roles('TENANT_OWNER')
  settings(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(updateTenantSettingsRequestSchema))
    body: unknown,
  ) {
    return this.tenants.updateSettings(
      this.asTenant(user),
      body as Parameters<TenantsService['updateSettings']>[1],
    );
  }

  @Get('billing')
  @Roles('TENANT_OWNER')
  billing(@CurrentUser() user: TenantAuthContext) {
    return this.tenants.billing(this.asTenant(user));
  }

  @Post('billing/checkout')
  @Roles('TENANT_OWNER')
  checkout(@CurrentUser() user: TenantAuthContext) {
    return this.tenants.billingCheckout(this.asTenant(user));
  }
}
