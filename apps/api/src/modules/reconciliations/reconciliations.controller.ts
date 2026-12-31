import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  createCbsReconciliationRequestSchema,
  listReconciliationsQuerySchema,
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
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ReconciliationsService } from './reconciliations.service';

@Controller('reconciliations')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class ReconciliationsController {
  constructor(private readonly reconciliations: ReconciliationsService) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Post('cbs')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  @UseGuards(ClientScopeGuard)
  createCbs(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(createCbsReconciliationRequestSchema))
    body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.reconciliations.createCbs(
      this.asTenant(user),
      body as Parameters<ReconciliationsService['createCbs']>[1],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }

  @Get()
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  list(
    @CurrentUser() user: TenantAuthContext,
    @Query(new ZodValidationPipe(listReconciliationsQuerySchema)) query: unknown,
  ) {
    return this.reconciliations.list(
      this.asTenant(user),
      query as Parameters<ReconciliationsService['list']>[1],
    );
  }
}
