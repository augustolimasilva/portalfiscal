import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  pricingExportQuerySchema,
  pricingSimulateRequestSchema,
  pricingSimulationsQuerySchema,
} from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PricingService } from './pricing.service';

@Controller('pricing')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Post('simulate')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  @UseGuards(ClientScopeGuard)
  simulate(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(pricingSimulateRequestSchema)) body: unknown,
  ) {
    return this.pricing.simulate(
      this.asTenant(user),
      body as Parameters<PricingService['simulate']>[1],
    );
  }

  @Get('simulations')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  list(
    @CurrentUser() user: TenantAuthContext,
    @Query(new ZodValidationPipe(pricingSimulationsQuerySchema)) query: unknown,
  ) {
    return this.pricing.list(
      this.asTenant(user),
      query as Parameters<PricingService['list']>[1],
    );
  }

  @Get('simulations/:id/export')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  @Header('Cache-Control', 'no-store')
  async export(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(pricingExportQuerySchema)) query: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsed = query as { format: 'csv' | 'xlsx' | 'pdf' };
    const file = await this.pricing.exportSimulation(
      this.asTenant(user),
      id,
      parsed.format,
    );
    res.setHeader('X-Fiscal-Rule-Version-Id', file.meta.fiscalRuleVersionId);
    res.setHeader('X-CRC-Disclaimer', encodeURIComponent(file.meta.disclaimer));
    return new StreamableFile(file.body, {
      type: file.contentType,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }
}
