import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  acceptInviteRequestSchema,
  loginTenantRequestSchema,
  registerTenantRequestSchema,
  verify2faRequestSchema,
} from '@saas-fiscal/shared';
import type { Response } from 'express';

import { TENANT_REFRESH_COOKIE } from '../../common/auth/auth-cookies';
import type { TenantAuthContext } from '../../common/auth/auth.types';
import {
  CurrentUser,
  type AuthedRequest,
} from '../../common/decorators/current-user.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import {
  getRequestIp,
  getUserAgent,
} from '../../common/http/request-meta';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { TenantAuthService } from './tenant-auth.service';

@Controller('auth')
export class TenantAuthController {
  constructor(private readonly auth: TenantAuthService) {}

  @Post('register')
  register(
    @Body(new ZodValidationPipe(registerTenantRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.register(
      body as Parameters<TenantAuthService['register']>[0],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
      res,
    );
  }

  @Post('login')
  login(
    @Body(new ZodValidationPipe(loginTenantRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.login(
      body as Parameters<TenantAuthService['login']>[0],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
      res,
    );
  }

  @Post('2fa/verify')
  verify2fa(
    @Body(new ZodValidationPipe(verify2faRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.verify2fa(
      body as Parameters<TenantAuthService['verify2fa']>[0],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
      res,
    );
  }

  @Post('refresh')
  refresh(
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.refresh(
      req.cookies?.[TENANT_REFRESH_COOKIE],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
      res,
    );
  }

  @Post('logout')
  @UseGuards(TenantAuthGuard, TenantAccessGuard)
  logout(
    @CurrentUser() user: TenantAuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return this.auth.logout(user, res);
  }

  @Get('me')
  @UseGuards(TenantAuthGuard, TenantAccessGuard)
  me(@CurrentUser() user: TenantAuthContext) {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return this.auth.me(user);
  }

  @Post('invites/accept')
  acceptInvite(
    @Body(new ZodValidationPipe(acceptInviteRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.acceptInvite(
      body as Parameters<TenantAuthService['acceptInvite']>[0],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
      res,
    );
  }
}
