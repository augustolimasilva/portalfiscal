import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  paginationQuerySchema,
  startImpersonationRequestSchema,
} from '@saas-fiscal/shared';
import { z } from 'zod';

import type { PlatformAuthContext } from '../../common/auth/auth.types';
import {
  CurrentUser,
  type AuthedRequest,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { PlatformAuthGuard } from '../../common/guards/platform-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import {
  getRequestIp,
  getUserAgent,
} from '../../common/http/request-meta';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuditLogService } from '../audit-log/audit-log.service';
import { ImpersonationService } from './impersonation.service';

const auditQuerySchema = paginationQuerySchema.extend({
  tenantId: z.string().uuid().optional(),
  action: z.string().optional(),
});

@Controller('admin')
@UseGuards(PlatformAuthGuard, RolesGuard)
export class ImpersonationController {
  constructor(
    private readonly impersonation: ImpersonationService,
    private readonly auditLog: AuditLogService,
  ) {}

  private asPlatform(user: PlatformAuthContext): PlatformAuthContext {
    if (user.realm !== 'platform') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Post('impersonate/end')
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT')
  end(
    @CurrentUser() user: PlatformAuthContext,
    @Req() req: AuthedRequest,
  ) {
    return this.impersonation.end(this.asPlatform(user), {
      ipAddress: getRequestIp(req),
      userAgent: getUserAgent(req),
    });
  }

  @Post('impersonate/:tenantId')
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT')
  start(
    @CurrentUser() user: PlatformAuthContext,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ZodValidationPipe(startImpersonationRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.impersonation.start(
      this.asPlatform(user),
      tenantId,
      body as Parameters<ImpersonationService['start']>[2],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }

  @Get('audit-logs')
  @Roles('PLATFORM_SUPER_ADMIN', 'PLATFORM_SUPPORT')
  auditLogs(
    @Query(new ZodValidationPipe(auditQuerySchema)) query: unknown,
  ) {
    const parsed = query as {
      page: number;
      pageSize: number;
      tenantId?: string;
      action?: string;
    };
    return this.auditLog.listForPlatform(parsed);
  }
}
