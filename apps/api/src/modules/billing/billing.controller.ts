import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  checkoutBillingRequestSchema,
  type CheckoutBillingRequest,
} from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantAccess } from '../../common/decorators/tenant-access.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BillingService } from './billing.service';

@Controller('tenants/billing')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Get()
  @Roles('TENANT_OWNER')
  @TenantAccess({ billing: true })
  getBilling(@CurrentUser() user: TenantAuthContext) {
    return this.billing.getBilling(this.asTenant(user));
  }

  @Post('checkout')
  @HttpCode(HttpStatus.OK)
  @Roles('TENANT_OWNER')
  @TenantAccess({ billing: true })
  checkout(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(checkoutBillingRequestSchema)) body: unknown,
  ) {
    return this.billing.checkout(
      this.asTenant(user),
      body as CheckoutBillingRequest,
    );
  }
}
