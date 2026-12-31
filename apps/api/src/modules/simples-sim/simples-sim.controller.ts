import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { simplesCompareRequestSchema } from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SimplesSimService } from './simples-sim.service';

@Controller('simples')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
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
  async pdf(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.simples.exportPdf(this.asTenant(user), id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.setHeader(
      'X-Fiscal-Rule-Version-Id',
      file.meta.fiscalRuleVersionId,
    );
    res.setHeader('X-CRC-Disclaimer', encodeURIComponent(file.meta.disclaimer));
    return new StreamableFile(file.body);
  }
}
