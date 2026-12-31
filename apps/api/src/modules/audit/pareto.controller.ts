import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  paretoFindingsQuerySchema,
  paretoSummaryQuerySchema,
  updateFindingStatusRequestSchema,
} from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import {
  CurrentUser,
  type AuthedRequest,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import {
  getRequestIp,
  getUserAgent,
} from '../../common/http/request-meta';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ParetoService } from './pareto.service';

/**
 * Rotas canônicas: `/api/prioridades/*`.
 * Alias `/api/pareto/*` mantido na transição até o PR de frontend (#42 / #37 web).
 */
@Controller(['prioridades', 'pareto'])
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class ParetoController {
  constructor(private readonly pareto: ParetoService) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Get('summary')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  summary(
    @CurrentUser() user: TenantAuthContext,
    @Query(new ZodValidationPipe(paretoSummaryQuerySchema)) query: unknown,
  ) {
    return this.pareto.summary(
      this.asTenant(user),
      query as Parameters<ParetoService['summary']>[1],
    );
  }

  @Get('findings')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  findings(
    @CurrentUser() user: TenantAuthContext,
    @Query(new ZodValidationPipe(paretoFindingsQuerySchema)) query: unknown,
  ) {
    return this.pareto.listFindings(
      this.asTenant(user),
      query as Parameters<ParetoService['listFindings']>[1],
    );
  }

  @Patch('findings/:id/status')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  updateStatus(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateFindingStatusRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.pareto.updateFindingStatus(
      this.asTenant(user),
      id,
      body as Parameters<ParetoService['updateFindingStatus']>[2],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }
}
