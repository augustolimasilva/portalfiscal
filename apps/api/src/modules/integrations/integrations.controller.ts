import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  createIntegrationRequestSchema,
  listCaptureJobsQuerySchema,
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
import { IntegrationsService } from './integrations.service';

@Controller('integrations')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Get()
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  list(@CurrentUser() user: TenantAuthContext) {
    return this.integrations.list(this.asTenant(user));
  }

  @Post()
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  create(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(createIntegrationRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.integrations.create(
      this.asTenant(user),
      body as Parameters<IntegrationsService['create']>[1],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }

  @Get('capture-jobs')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  listCaptureJobs(
    @CurrentUser() user: TenantAuthContext,
    @Query(new ZodValidationPipe(listCaptureJobsQuerySchema)) query: unknown,
  ) {
    return this.integrations.listCaptureJobs(
      this.asTenant(user),
      query as Parameters<IntegrationsService['listCaptureJobs']>[1],
    );
  }

  @Post(':id/sync')
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  sync(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthedRequest,
  ) {
    return this.integrations.sync(this.asTenant(user), id, {
      ipAddress: getRequestIp(req),
      userAgent: getUserAgent(req),
    });
  }

  /**
   * Reprocessamento diagnóstico de job de captura FAILED.
   * Em impersonação, somente DIAGNOSTIC_RETRY (guard) + auditoria.
   */
  @Post('capture-jobs/:jobId/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  retryCaptureJob(
    @CurrentUser() user: TenantAuthContext,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Req() req: AuthedRequest,
  ) {
    return this.integrations.retryCaptureJob(this.asTenant(user), jobId, {
      ipAddress: getRequestIp(req),
      userAgent: getUserAgent(req),
    });
  }
}
