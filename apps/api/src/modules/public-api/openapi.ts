import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';

import { PublicApiModule } from './public-api.module';

const errorEnvelopeSchema = {
  type: 'object' as const,
  required: ['code', 'message', 'correlationId'],
  properties: {
    code: { type: 'string' as const },
    message: { type: 'string' as const },
    details: {},
    correlationId: { type: 'string' as const, format: 'uuid' as const },
  },
};

const fiscalMetaSchema = {
  type: 'object' as const,
  required: [
    'fiscalRuleVersionId',
    'rtcRegularVersion',
    'cclasstribDate',
    'siscomexNcmDate',
    'disclaimer',
  ],
  properties: {
    fiscalRuleVersionId: { type: 'string' as const, format: 'uuid' as const },
    rtcRegularVersion: { type: 'string' as const },
    cclasstribDate: { type: 'string' as const },
    siscomexNcmDate: { type: 'string' as const },
    disclaimer: { type: 'string' as const },
  },
};

/**
 * OpenAPI da API pública v1 (CA-67.40 + QA O2/E2E5).
 * Apenas `/api/v1/*`; montado em `/api/docs` e `/api/docs-json`.
 */
export function buildPublicApiOpenApiDocument(
  app?: INestApplication,
): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('PortalFiscal API Pública v1')
    .setDescription(
      [
        'API REST autenticada por `X-API-Key` (`fp_live_...`).',
        'Rotas `POST` exigem header `Idempotency-Key` (1–255 ASCII visíveis, TTL 24h).',
        '',
        'Erros de idempotência:',
        '- `400 IDEMPOTENCY_KEY_REQUIRED` — header ausente',
        '- `400 VALIDATION_FAILED` — formato inválido (vazio, >255, fora de ASCII visível)',
        '- `409 IDEMPOTENCY_KEY_REUSED` — mesma chave, corpo diferente',
        '- `425 IDEMPOTENCY_REQUEST_IN_PROGRESS` — primeira requisição ainda em andamento',
        '',
        'Envelope de erro: `{ code, message, details?, correlationId }`.',
        'Respostas fiscais incluem `meta` com disclaimer CRC.',
      ].join('\n'),
    )
    .setVersion('1.0.0')
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'X-API-Key',
        description: 'Chave do escritório (`fp_live_...`)',
      },
      'X-API-Key',
    )
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'Idempotency-Key',
        description: 'Obrigatório em POST /api/v1/*',
      },
      'Idempotency-Key',
    )
    .addTag('Public API v1')
    .build();

  // Inclui só o módulo público; paths internos não entram no documento.
  const scanned = app
    ? SwaggerModule.createDocument(app, config, {
        include: [PublicApiModule],
        deepScanRoutes: false,
      })
    : ({
        ...config,
        paths: {},
        components: { schemas: {}, securitySchemes: config.components?.securitySchemes },
      } as OpenAPIObject);

  const document: OpenAPIObject = {
    ...scanned,
    paths: {
      '/api/v1/audits/xml': {
        post: {
          tags: ['Public API v1'],
          summary: 'Auditoria síncrona de 1 XML (não persiste, não conta cota)',
          // AND: ambos os headers são obrigatórios.
          security: [{ 'X-API-Key': [], 'Idempotency-Key': [] }],
          parameters: [
            {
              name: 'X-API-Key',
              in: 'header',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'Idempotency-Key',
              in: 'header',
              required: true,
              schema: { type: 'string', minLength: 1, maxLength: 255 },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['xmlUtf8'],
                  properties: {
                    xmlUtf8: { type: 'string' },
                    competence: {
                      type: 'string',
                      pattern: '^\\d{4}-(0[1-9]|1[0-2])$',
                    },
                    clientCnpj: { type: 'string', pattern: '^\\d{14}$' },
                  },
                },
              },
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['file'],
                  properties: {
                    file: { type: 'string', format: 'binary' },
                    competence: { type: 'string' },
                    clientCnpj: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Achados + meta CRC (`persisted: false`)',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      accessKey44: { type: 'string' },
                      persisted: { type: 'boolean', enum: [false] },
                      meta: fiscalMetaSchema,
                    },
                  },
                },
              },
            },
            '400': {
              description:
                'IDEMPOTENCY_KEY_REQUIRED | VALIDATION_FAILED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '401': {
              description: 'API Key ausente/inválida/revogada',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '403': {
              description: 'Escopo insuficiente ou TENANT_PAST_DUE / ACCESS_DENIED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '409': {
              description: 'IDEMPOTENCY_KEY_REUSED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '413': {
              description: 'BATCH_TOO_LARGE (XML > 10 MiB)',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '425': {
              description: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '429': {
              description: 'RATE_LIMIT_EXCEEDED (Retry-After + X-RateLimit-*)',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
          },
        },
      },
      '/api/v1/audits/batches': {
        post: {
          tags: ['Public API v1'],
          summary: 'Cria lote assíncrono (até 2.000 XMLs, source=PUBLIC_API)',
          security: [{ 'X-API-Key': [], 'Idempotency-Key': [] }],
          parameters: [
            {
              name: 'X-API-Key',
              in: 'header',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'Idempotency-Key',
              in: 'header',
              required: true,
              schema: { type: 'string', minLength: 1, maxLength: 255 },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['file', 'clientCnpj', 'competence'],
                  properties: {
                    file: {
                      type: 'string',
                      format: 'binary',
                      description: 'Arquivo .xml ou .zip',
                    },
                    clientCnpj: { type: 'string', pattern: '^\\d{14}$' },
                    competence: {
                      type: 'string',
                      pattern: '^\\d{4}-(0[1-9]|1[0-2])$',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '202': {
              description: 'batchId enfileirado + meta CRC',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: [
                      'batchId',
                      'status',
                      'clientId',
                      'competence',
                      'statusUrl',
                      'meta',
                    ],
                    properties: {
                      batchId: { type: 'string', format: 'uuid' },
                      status: { type: 'string', enum: ['QUEUED'] },
                      clientId: { type: 'string', format: 'uuid' },
                      competence: { type: 'string' },
                      statusUrl: { type: 'string' },
                      meta: fiscalMetaSchema,
                    },
                  },
                },
              },
            },
            '400': {
              description:
                'IDEMPOTENCY_KEY_REQUIRED | VALIDATION_FAILED | BATCH_TOO_LARGE',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '401': {
              description: 'API Key ausente/inválida/revogada',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '402': {
              description: 'TENANT_QUOTA_EXCEEDED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '403': {
              description: 'Escopo / TENANT_PAST_DUE',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '404': {
              description: 'CLIENT_NOT_FOUND',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '409': {
              description: 'IDEMPOTENCY_KEY_REUSED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '425': {
              description: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '429': {
              description: 'RATE_LIMIT_EXCEEDED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
          },
        },
      },
      '/api/v1/audits/batches/{id}': {
        get: {
          tags: ['Public API v1'],
          summary: 'Status do lote PUBLIC_API',
          security: [{ 'X-API-Key': [] }],
          parameters: [
            {
              name: 'X-API-Key',
              in: 'header',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: {
            '200': {
              description: 'Status + meta CRC',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      batchId: { type: 'string', format: 'uuid' },
                      status: { type: 'string' },
                      meta: fiscalMetaSchema,
                    },
                  },
                },
              },
            },
            '400': {
              description: 'VALIDATION_FAILED (id não-UUID)',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '401': {
              description: 'API Key inválida',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '403': {
              description: 'Escopo / TENANT_ACCESS_DENIED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '404': {
              description: 'BATCH_NOT_FOUND',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '429': {
              description: 'RATE_LIMIT_EXCEEDED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
          },
        },
      },
      '/api/v1/clients/{cnpj}/risk-summary': {
        get: {
          tags: ['Public API v1'],
          summary: 'Resumo de risco por CNPJ e competência',
          security: [{ 'X-API-Key': [] }],
          parameters: [
            {
              name: 'X-API-Key',
              in: 'header',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'cnpj',
              in: 'path',
              required: true,
              schema: { type: 'string', pattern: '^\\d{14}$' },
            },
            {
              name: 'competence',
              in: 'query',
              required: true,
              schema: {
                type: 'string',
                pattern: '^\\d{4}-(0[1-9]|1[0-2])$',
              },
            },
          ],
          responses: {
            '200': {
              description: 'Resumo (totais zerados se sem dados) + meta CRC',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      cnpj: { type: 'string' },
                      competence: { type: 'string' },
                      meta: fiscalMetaSchema,
                    },
                  },
                },
              },
            },
            '400': {
              description: 'VALIDATION_FAILED (competence)',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '401': {
              description: 'API Key inválida',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '403': {
              description: 'Escopo / TENANT_ACCESS_DENIED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '404': {
              description: 'CLIENT_NOT_FOUND',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '429': {
              description: 'RATE_LIMIT_EXCEEDED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
          },
        },
      },
      '/api/v1/classify/cclasstrib': {
        post: {
          tags: ['Public API v1'],
          summary:
            'Sugestão CST/cClassTrib (grava AI_SUGGESTED|MANUAL_REVIEW, nunca aprova)',
          security: [{ 'X-API-Key': [], 'Idempotency-Key': [] }],
          parameters: [
            {
              name: 'X-API-Key',
              in: 'header',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'Idempotency-Key',
              in: 'header',
              required: true,
              schema: { type: 'string', minLength: 1, maxLength: 255 },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['clientCnpj', 'ncm', 'cfop', 'xProd'],
                  properties: {
                    clientCnpj: { type: 'string', pattern: '^\\d{14}$' },
                    ncm: { type: 'string', pattern: '^\\d{8}$' },
                    cfop: { type: 'string', pattern: '^\\d{4}$' },
                    xProd: { type: 'string', minLength: 1, maxLength: 500 },
                    cst: { type: 'string' },
                    cClassTrib: { type: 'string' },
                    competence: {
                      type: 'string',
                      pattern: '^\\d{4}-(0[1-9]|1[0-2])$',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Sugestão + catalogStatus + meta CRC',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      catalogId: { type: 'string', format: 'uuid' },
                      catalogStatus: {
                        type: 'string',
                        enum: ['AI_SUGGESTED', 'MANUAL_REVIEW', 'APPROVED'],
                      },
                      meta: fiscalMetaSchema,
                    },
                  },
                },
              },
            },
            '400': {
              description: 'IDEMPOTENCY_KEY_REQUIRED | VALIDATION_FAILED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '401': {
              description: 'API Key inválida',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '402': {
              description: 'AI_CREDITS_INSUFFICIENT',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '403': {
              description: 'Escopo / TENANT_PAST_DUE',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '404': {
              description: 'CLIENT_NOT_FOUND',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '409': {
              description: 'IDEMPOTENCY_KEY_REUSED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '425': {
              description: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
            '429': {
              description: 'RATE_LIMIT_EXCEEDED',
              content: { 'application/json': { schema: errorEnvelopeSchema } },
            },
          },
        },
      },
    },
  };

  return document;
}

export function setupPublicApiOpenApi(app: INestApplication): void {
  const document = buildPublicApiOpenApiDocument(app);
  // Com globalPrefix `api` + useGlobalPrefix: rotas em /api/docs e /api/docs-json.
  SwaggerModule.setup('docs', app, document, {
    useGlobalPrefix: true,
    jsonDocumentUrl: 'docs-json',
  });
}
