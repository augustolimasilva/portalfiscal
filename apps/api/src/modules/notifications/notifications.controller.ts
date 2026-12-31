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
  listNotificationsQuerySchema,
  notificationPreviewRequestSchema,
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
import { NotificationsService } from './notifications.service';

@Controller('notifications')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Post('preview')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  @UseGuards(ClientScopeGuard)
  preview(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(notificationPreviewRequestSchema)) body: unknown,
  ) {
    return this.notifications.preview(
      this.asTenant(user),
      body as Parameters<NotificationsService['preview']>[1],
    );
  }

  @Post(':id/confirm-send')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  confirmSend(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthedRequest,
  ) {
    return this.notifications.confirmSend(this.asTenant(user), id, {
      ipAddress: getRequestIp(req),
      userAgent: getUserAgent(req),
    });
  }

  @Get()
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  list(
    @CurrentUser() user: TenantAuthContext,
    @Query(new ZodValidationPipe(listNotificationsQuerySchema)) query: unknown,
  ) {
    return this.notifications.list(
      this.asTenant(user),
      query as Parameters<NotificationsService['list']>[1],
    );
  }
}
