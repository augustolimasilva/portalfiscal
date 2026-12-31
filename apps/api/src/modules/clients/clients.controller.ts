import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  assignClientRequestSchema,
  createClientRequestSchema,
  paginationQuerySchema,
  updateClientRequestSchema,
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
import { ClientsService } from './clients.service';

@Controller('clients')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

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
    @Query(new ZodValidationPipe(paginationQuerySchema)) query: unknown,
  ) {
    return this.clients.list(
      this.asTenant(user),
      query as { page: number; pageSize: number },
    );
  }

  @Post()
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  create(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(createClientRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.clients.create(
      this.asTenant(user),
      body as Parameters<ClientsService['create']>[1],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }

  @Get(':id')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST', 'VIEWER')
  @UseGuards(ClientScopeGuard)
  getOne(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.clients.getById(this.asTenant(user), id);
  }

  @Patch(':id')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  update(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateClientRequestSchema)) body: unknown,
  ) {
    return this.clients.update(
      this.asTenant(user),
      id,
      body as Parameters<ClientsService['update']>[2],
    );
  }

  @Delete(':id')
  @Roles('TENANT_OWNER')
  remove(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthedRequest,
  ) {
    return this.clients.remove(this.asTenant(user), id, {
      ipAddress: getRequestIp(req),
      userAgent: getUserAgent(req),
    });
  }

  @Get(':id/assignments')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  listAssignments(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.clients.listAssignments(this.asTenant(user), id);
  }

  @Post(':id/assignments')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  assign(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(assignClientRequestSchema)) body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.clients.assign(
      this.asTenant(user),
      id,
      body as Parameters<ClientsService['assign']>[2],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }

  @Delete(':id/assignments/:userId')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN')
  unassign(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: AuthedRequest,
  ) {
    return this.clients.unassign(this.asTenant(user), id, userId, {
      ipAddress: getRequestIp(req),
      userAgent: getUserAgent(req),
    });
  }
}
