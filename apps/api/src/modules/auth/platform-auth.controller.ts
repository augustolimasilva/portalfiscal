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
  loginPlatformRequestSchema,
  setupPlatformTotpRequestSchema,
  verify2faRequestSchema,
} from '@saas-fiscal/shared';
import type { Response } from 'express';

import { PLATFORM_REFRESH_COOKIE } from '../../common/auth/auth-cookies';
import type { PlatformAuthContext } from '../../common/auth/auth.types';
import {
  CurrentUser,
  type AuthedRequest,
} from '../../common/decorators/current-user.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { PlatformAuthGuard } from '../../common/guards/platform-auth.guard';
import {
  getRequestIp,
  getUserAgent,
} from '../../common/http/request-meta';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PlatformAuthService } from './platform-auth.service';

@Controller('admin/auth')
export class PlatformAuthController {
  constructor(private readonly auth: PlatformAuthService) {}

  @Post('login')
  login(
    @Body(new ZodValidationPipe(loginPlatformRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.auth.login(
      body as Parameters<PlatformAuthService['login']>[0],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }

  @Post('2fa/setup')
  setup2fa(
    @Body(new ZodValidationPipe(setupPlatformTotpRequestSchema)) body: unknown,
  ) {
    return this.auth.setup2fa(
      body as Parameters<PlatformAuthService['setup2fa']>[0],
    );
  }

  @Post('2fa')
  verify2fa(
    @Body(new ZodValidationPipe(verify2faRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.verify2fa(
      body as Parameters<PlatformAuthService['verify2fa']>[0],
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
      req.cookies?.[PLATFORM_REFRESH_COOKIE],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
      res,
    );
  }

  @Post('logout')
  @UseGuards(PlatformAuthGuard)
  logout(
    @CurrentUser() user: PlatformAuthContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (user.realm !== 'platform') {
      throw ApiException.unauthorized();
    }
    return this.auth.logout(user, res);
  }

  @Get('me')
  @UseGuards(PlatformAuthGuard)
  me(@CurrentUser() user: PlatformAuthContext) {
    if (user.realm !== 'platform') {
      throw ApiException.unauthorized();
    }
    return this.auth.me(user);
  }
}
