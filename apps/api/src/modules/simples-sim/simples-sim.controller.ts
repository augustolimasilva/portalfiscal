import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { simplesCompareRequestSchema } from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SimplesSimService } from './simples-sim.service';

@Controller('simples')
@UseGuards(TenantAuthGuard, RolesGuard)
export class SimplesSimController {
  constructor(private readonly simples: SimplesSimService) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Post('compare')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  @UseGuards(ClientScopeGuard)
  compare(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(simplesCompareRequestSchema)) body: unknown,
  ) {
    return this.simples.compare(
      this.asTenant(user),
      body as Parameters<SimplesSimService['compare']>[1],
    );
  }

  @Get('simulations/:id/pdf')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  pdf(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) _id: string,
  ) {
    this.asTenant(user);
    this.simples.pdfNotImplemented();
  }
}
