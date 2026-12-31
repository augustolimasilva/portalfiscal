import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  adminAuditLogsQuerySchema,
  adminEstablishmentErrorsQuerySchema,
  adminEstablishmentsProcessingQuerySchema,
  adminListPlansQuerySchema,
  adminListTenantsQuerySchema,
} from '@saas-fiscal/shared';

import type { PlatformAuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { PlatformAuthGuard } from '../../common/guards/platform-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AdminAuditService } from './admin-audit.service';
import { AdminBatchesService } from './admin-batches.service';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminEstablishmentsService } from './admin-establishments.service';
import { AdminPlansService } from './admin-plans.service';
import { AdminTenantsService } from './admin-tenants.service';

@Controller('admin')
@UseGuards(PlatformAuthGuard, RolesGuard)
export class AdminCrmController {
  constructor(
    private readonly dashboard: AdminDashboardService,
    private readonly tenants: AdminTenantsService,
    private readonly plans: AdminPlansService,
    private readonly establishments: AdminEstablishmentsService,
    private readonly batches: AdminBatchesService,
    private readonly audit: AdminAuditService,
  ) {}

  private asPlatform(user: PlatformAuthContext): PlatformAuthContext {
    if (user.realm !== 'platform') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Get('dashboard')
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT', 'PLATFORM_SALES_CS')
  getDashboard() {
    return this.dashboard.getDashboard();
  }

  @Get('tenants')
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT', 'PLATFORM_SALES_CS')
  listTenants(
    @Query(new ZodValidationPipe(adminListTenantsQuerySchema)) query: unknown,
  ) {
    return this.tenants.list(
      query as Parameters<AdminTenantsService['list']>[0],
    );
  }

  @Patch('tenants/:id/plan')
  @Roles('PLATFORM_SUPER_ADMIN')
  patchTenantPlan(
    @CurrentUser() user: PlatformAuthContext,
    @Param('id', ParseUUIDPipe) tenantId: string,
    @Body() body: unknown,
  ) {
    return this.tenants.patchPlan(this.asPlatform(user), tenantId, body);
  }

  @Get('plans')
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT', 'PLATFORM_SALES_CS')
  listPlans(
    @Query(new ZodValidationPipe(adminListPlansQuerySchema)) query: unknown,
  ) {
    const parsed = query as { includeInactive: boolean };
    return this.plans.list(parsed.includeInactive);
  }

  @Post('plans')
  @Roles('PLATFORM_SUPER_ADMIN')
  createPlan(
    @CurrentUser() user: PlatformAuthContext,
    @Body() body: unknown,
  ) {
    return this.plans.create(this.asPlatform(user), body);
  }

  @Patch('plans/:id')
  @Roles('PLATFORM_SUPER_ADMIN')
  patchPlan(
    @CurrentUser() user: PlatformAuthContext,
    @Param('id', ParseUUIDPipe) planId: string,
    @Body() body: unknown,
  ) {
    return this.plans.patch(this.asPlatform(user), planId, body);
  }

  @Post('plans/:id/deactivate')
  @HttpCode(200)
  @Roles('PLATFORM_SUPER_ADMIN')
  deactivatePlan(
    @CurrentUser() user: PlatformAuthContext,
    @Param('id', ParseUUIDPipe) planId: string,
  ) {
    return this.plans.setActive(this.asPlatform(user), planId, false);
  }

  @Post('plans/:id/activate')
  @HttpCode(200)
  @Roles('PLATFORM_SUPER_ADMIN')
  activatePlan(
    @CurrentUser() user: PlatformAuthContext,
    @Param('id', ParseUUIDPipe) planId: string,
  ) {
    return this.plans.setActive(this.asPlatform(user), planId, true);
  }

  @Get('establishments/processing')
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT')
  listProcessing(
    @Query(new ZodValidationPipe(adminEstablishmentsProcessingQuerySchema))
    query: unknown,
  ) {
    return this.establishments.listProcessing(
      query as Parameters<AdminEstablishmentsService['listProcessing']>[0],
    );
  }

  @Get('establishments/:clientId/errors')
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT')
  listErrors(
    @Param('clientId', ParseUUIDPipe) clientId: string,
    @Query(new ZodValidationPipe(adminEstablishmentErrorsQuerySchema))
    query: unknown,
  ) {
    return this.establishments.listErrors(
      clientId,
      query as Parameters<AdminEstablishmentsService['listErrors']>[0],
    );
  }

  @Post('batches/:id/reprocess')
  @HttpCode(200)
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT')
  reprocessBatch(
    @CurrentUser() user: PlatformAuthContext,
    @Param('id', ParseUUIDPipe) batchId: string,
  ) {
    return this.batches.reprocess(this.asPlatform(user), batchId);
  }

  @Get('audit-logs')
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT')
  listAuditLogs(
    @Query(new ZodValidationPipe(adminAuditLogsQuerySchema)) query: unknown,
  ) {
    return this.audit.list(
      query as Parameters<AdminAuditService['list']>[0],
    );
  }
}
