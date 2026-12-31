import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  approveCatalogSuggestionRequestSchema,
  classifyCclasstribRequestSchema,
  pricingExplainRequestSchema,
  reportExecutiveSummaryRequestSchema,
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
import { getRequestIp, getUserAgent } from '../../common/http/request-meta';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AiCopilotService } from './ai-copilot.service';
import { CatalogService } from './catalog.service';

@Controller('ai')
@UseGuards(TenantAuthGuard, TenantAccessGuard, RolesGuard)
export class AiCopilotController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly copilot: AiCopilotService,
  ) {}

  private asTenant(user: TenantAuthContext): TenantAuthContext {
    if (user.realm !== 'tenant') {
      throw ApiException.unauthorized();
    }
    return user;
  }

  @Post('classify/cclasstrib')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  @UseGuards(ClientScopeGuard)
  async classify(
    @CurrentUser() user: TenantAuthContext,
    @Body(new ZodValidationPipe(classifyCclasstribRequestSchema)) body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.catalog.classify(
      this.asTenant(user),
      body as Parameters<CatalogService['classify']>[1],
    );
    if (
      result &&
      typeof result === 'object' &&
      'accepted' in result &&
      result.accepted === true
    ) {
      res.status(202);
    }
    return result;
  }

  @Post('suggestions/:catalogId/approve')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  approve(
    @CurrentUser() user: TenantAuthContext,
    @Param('catalogId', ParseUUIDPipe) catalogId: string,
    @Body(new ZodValidationPipe(approveCatalogSuggestionRequestSchema))
    body: unknown,
    @Req() req: AuthedRequest,
  ) {
    return this.catalog.approve(
      this.asTenant(user),
      catalogId,
      body as Parameters<CatalogService['approve']>[2],
      { ipAddress: getRequestIp(req), userAgent: getUserAgent(req) },
    );
  }

  @Post('findings/:id/explain')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  explainFinding(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) findingId: string,
  ) {
    return this.copilot.explainFinding(this.asTenant(user), findingId);
  }

  @Post('reports/:id/executive-summary')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  executiveSummary(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) reportId: string,
    @Body(new ZodValidationPipe(reportExecutiveSummaryRequestSchema))
    body: unknown,
  ) {
    return this.copilot.executiveSummary(
      this.asTenant(user),
      reportId,
      body as Parameters<AiCopilotService['executiveSummary']>[2],
    );
  }

  @Post('pricing/:id/explain')
  @Roles('TENANT_OWNER', 'FISCAL_ADMIN', 'FISCAL_ANALYST')
  explainPricing(
    @CurrentUser() user: TenantAuthContext,
    @Param('id', ParseUUIDPipe) simulationId: string,
    @Body(new ZodValidationPipe(pricingExplainRequestSchema)) body: unknown,
  ) {
    return this.copilot.explainPricing(
      this.asTenant(user),
      simulationId,
      body as Parameters<AiCopilotService['explainPricing']>[2],
    );
  }
}
