import {
  Body,
  Controller,
  Delete,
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
  createApiKeyRequestSchema,
  listApiKeysQuerySchema,
  type CreateApiKeyRequest,
  type ListApiKeysQuery,
} from '@saas-fiscal/shared';
import type { Request } from 'express';

import type { TenantAuthContext } from '../../common/auth/auth.types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantAccess } from '../../common/decorators/tenant-access.decorator';
import { ApiException } from '../../common/errors/api.exception';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TenantAccessGuard } from '../../common/guards/tenant-access.guard';
import { TenantAuthGuard } from '../../common/guards/tenant-auth.guard';
import { ParseUuidParamPipe } from '../../common/pipes/parse-uuid-param.pipe';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ApiKeysService } from './api-keys.service';

@Controller('api-keys')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
@Roles('TENANT_OWNER')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  private asTenant(user: TenantAuthContext): void {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
  }

  @Get()
  list(
    @CurrentUser() user: TenantAuthContext,
    @Query(new ZodValidationPipe(listApiKeysQuerySchema))
    query: ListApiKeysQuery,
  ) {
    this.asTenant(user);
    return this.apiKeys.list(user, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(createApiKeyRequestSchema))
    body: CreateApiKeyRequest,
    @Req() req: Request,
  ) {
    this.asTenant(user);
    return this.apiKeys.create(user, body, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @TenantAccess({ ownerRevoke: true })
  async revoke(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', new ParseUuidParamPipe('Identificador da API Key')) id: string,
    @Req() req: Request,
  ): Promise<void> {
    this.asTenant(user);
    await this.apiKeys.revoke(user, id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
