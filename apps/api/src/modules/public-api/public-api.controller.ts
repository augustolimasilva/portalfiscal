import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  publicAuditXmlJsonSchema,
  publicClassifyRequestSchema,
  publicCreateBatchFieldsSchema,
  publicRiskSummaryQuerySchema,
  type PublicAuditXmlJson,
  type PublicClassifyRequest,
  type PublicCreateBatchFields,
  type PublicRiskSummaryQuery,
} from '@saas-fiscal/shared';
import type { Request } from 'express';
import { memoryStorage } from 'multer';

import { ApiException } from '../../common/errors/api.exception';
import { ParseUuidParamPipe } from '../../common/pipes/parse-uuid-param.pipe';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { translateZodIssueMessage } from '../../common/validation/zod-pt';
import { RequireApiKeyScope } from './decorators/require-api-key-scope.decorator';
import type { ApiKeyAuthedRequest } from './guards/api-key.guard';
import { ApiKeyGuard } from './guards/api-key.guard';
import { IdempotencyInterceptor } from './interceptors/idempotency.interceptor';
import { PublicApiService } from './public-api.service';

@Controller('v1')
@UseGuards(ApiKeyGuard)
export class PublicApiController {
  constructor(private readonly publicApi: PublicApiService) {}

  private auth(req: ApiKeyAuthedRequest) {
    const auth = req.apiKeyAuth;
    if (!auth) {
      throw ApiException.unauthorized();
    }
    return auth;
  }

  @Post('audits/xml')
  @HttpCode(HttpStatus.OK)
  @RequireApiKeyScope('audits:write')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
    IdempotencyInterceptor,
  )
  async auditXml(
    @Req() req: ApiKeyAuthedRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const auth = this.auth(req);

    if (file?.buffer) {
      const competence =
        typeof body.competence === 'string' ? body.competence : undefined;
      const clientCnpj =
        typeof body.clientCnpj === 'string' ? body.clientCnpj : undefined;
      if (competence != null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(competence)) {
        throw ApiException.validation('competence deve ser YYYY-MM');
      }
      if (clientCnpj != null && !/^\d{14}$/.test(clientCnpj)) {
        throw ApiException.validation('CNPJ deve conter 14 dígitos');
      }
      return this.publicApi.auditXmlSync({
        auth,
        xmlUtf8: file.buffer.toString('utf8'),
        competence,
        clientCnpj,
      });
    }

    const parsed = publicAuditXmlJsonSchema.safeParse(body);
    if (!parsed.success) {
      throw ApiException.validation('Dados de entrada inválidos', {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: translateZodIssueMessage(issue.message),
        })),
      });
    }
    return this.publicApi.auditXmlFromJson(auth, parsed.data as PublicAuditXmlJson);
  }

  @Post('audits/batches')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequireApiKeyScope('audits:write')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 200 * 1024 * 1024 },
    }),
    IdempotencyInterceptor,
  )
  async createBatch(
    @Req() req: ApiKeyAuthedRequest,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    const auth = this.auth(req);
    if (!file?.buffer) {
      throw ApiException.validation('Arquivo (file) é obrigatório');
    }
    const fields = publicCreateBatchFieldsSchema.safeParse({
      clientCnpj: body.clientCnpj,
      competence: body.competence,
    });
    if (!fields.success) {
      throw ApiException.validation('Dados de entrada inválidos', {
        issues: fields.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: translateZodIssueMessage(issue.message),
        })),
      });
    }
    const data = fields.data as PublicCreateBatchFields;
    return this.publicApi.createBatch({
      auth,
      clientCnpj: data.clientCnpj,
      competence: data.competence,
      fileName: file.originalname || 'upload.bin',
      buffer: file.buffer,
    });
  }

  @Get('audits/batches/:id')
  @RequireApiKeyScope('audits:read')
  getBatch(
    @Req() req: ApiKeyAuthedRequest,
    @Param('id', new ParseUuidParamPipe('Identificador do lote')) id: string,
  ) {
    return this.publicApi.getBatchStatus(this.auth(req), id);
  }

  @Get('clients/:cnpj/risk-summary')
  @RequireApiKeyScope('audits:read')
  riskSummary(
    @Req() req: ApiKeyAuthedRequest,
    @Param('cnpj') cnpj: string,
    @Query(new ZodValidationPipe(publicRiskSummaryQuerySchema))
    query: PublicRiskSummaryQuery,
  ) {
    if (!/^\d{14}$/.test(cnpj)) {
      throw ApiException.validation('CNPJ deve conter 14 dígitos');
    }
    return this.publicApi.riskSummary({
      auth: this.auth(req),
      cnpj,
      competence: query.competence,
    });
  }

  @Post('classify/cclasstrib')
  @HttpCode(HttpStatus.OK)
  @RequireApiKeyScope('classify:write')
  @UseInterceptors(IdempotencyInterceptor)
  classify(
    @Req() req: ApiKeyAuthedRequest,
    @Body(new ZodValidationPipe(publicClassifyRequestSchema))
    body: PublicClassifyRequest,
  ) {
    return this.publicApi.classify({
      auth: this.auth(req),
      body,
    });
  }
}
