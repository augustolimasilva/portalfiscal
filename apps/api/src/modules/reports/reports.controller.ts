import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  generateReportRequestSchema,
  listReportsQuerySchema,
} from '@saas-fiscal/shared';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import {
  CurrentUser,
  type AuthedRequest,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { ClientScopeGuard } from '../../common/guards/client-scope.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import {
  getRequestIp,
  getUserAgent,
} from '../../common/http/request-meta';
import { UuidParamPipe } from '../../common/pipes/parse-uuid.pipe';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ReportsService } from './reports.service';

@Controller('reports')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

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
    @Query(new ZodValidationPipe(listReportsQuerySchema)) query: unknown,
  ) {
    return this.reports.list(
      this.asTenant(user),
      query as Parameters<ReportsService['list']>[1],
    );
  }

  @Post('generate')
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  @UseGuards(ClientScopeGuard)
  generate(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(generateReportRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.reports.generate(
      this.asTenant(user),
      body as Parameters<ReportsService['generate']>[1],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }

  @Get(':id/preview')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  preview(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', UuidParamPipe) id: string,
  ) {
    return this.reports.preview(this.asTenant(user), id);
  }

  @Get(':id/download')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  download(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', UuidParamPipe) id: string,
    @Req() req: AuthedRequest,
  ) {
    return this.reports.download(this.asTenant(user), id, {
      ipAddress: getRequestIp(req),
      userAgent: getUserAgent(req),
    });
  }
}
