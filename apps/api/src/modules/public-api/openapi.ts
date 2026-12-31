import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';

/**
 * OpenAPI da API pública v1 (CA-67.40).
 * Documenta X-API-Key, Idempotency-Key e erros 400/409/425.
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
        '- `400 VALIDATION_FAILED` — formato inválido',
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

  const document = app
    ? SwaggerModule.createDocument(app, config, {
        include: [],
        deepScanRoutes: true,
      })
    : ({
        ...config,
        paths: {},
      } as OpenAPIObject);

  // Garante paths públicos no documento mesmo sem decorators ricos.
  document.paths = {
    ...document.paths,
    '/api/v1/audits/xml': {
      post: {
        tags: ['Public API v1'],
        summary: 'Auditoria síncrona de 1 XML (não persiste, não conta cota)',
        security: [{ 'X-API-Key': [] }, { 'Idempotency-Key': [] }],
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
        responses: {
          '200': { description: 'Achados + meta CRC (`persisted: false`)' },
          '400': {
            description:
              'IDEMPOTENCY_KEY_REQUIRED | VALIDATION_FAILED | BATCH_TOO_LARGE',
          },
          '401': { description: 'API Key ausente/inválida/revogada' },
          '403': { description: 'Escopo insuficiente ou TENANT_PAST_DUE / ACCESS_DENIED' },
          '409': { description: 'IDEMPOTENCY_KEY_REUSED' },
          '425': { description: 'IDEMPOTENCY_REQUEST_IN_PROGRESS' },
          '429': { description: 'Rate limit' },
        },
      },
    },
    '/api/v1/audits/batches': {
      post: {
        tags: ['Public API v1'],
        summary: 'Cria lote assíncrono (até 2.000 XMLs, source=PUBLIC_API)',
        security: [{ 'X-API-Key': [] }, { 'Idempotency-Key': [] }],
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
            schema: { type: 'string' },
          },
        ],
        responses: {
          '202': { description: 'batchId enfileirado' },
          '400': { description: 'IDEMPOTENCY_KEY_REQUIRED | VALIDATION_FAILED | BATCH_TOO_LARGE' },
          '402': { description: 'TENANT_QUOTA_EXCEEDED' },
          '403': { description: 'Escopo / TENANT_PAST_DUE' },
          '404': { description: 'CLIENT_NOT_FOUND' },
          '409': { description: 'IDEMPOTENCY_KEY_REUSED' },
          '425': { description: 'IDEMPOTENCY_REQUEST_IN_PROGRESS' },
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
          '200': { description: 'Status + meta CRC' },
          '401': { description: 'API Key inválida' },
          '403': { description: 'Escopo / TENANT_ACCESS_DENIED' },
          '404': { description: 'BATCH_NOT_FOUND' },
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
            schema: { type: 'string' },
          },
          {
            name: 'competence',
            in: 'query',
            required: true,
            schema: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' },
          },
        ],
        responses: {
          '200': { description: 'Resumo (totais zerados se sem dados) + meta CRC' },
          '400': { description: 'VALIDATION_FAILED (competence)' },
          '404': { description: 'CLIENT_NOT_FOUND' },
        },
      },
    },
    '/api/v1/classify/cclasstrib': {
      post: {
        tags: ['Public API v1'],
        summary: 'Sugestão CST/cClassTrib (grava AI_SUGGESTED|MANUAL_REVIEW, nunca aprova)',
        security: [{ 'X-API-Key': [] }, { 'Idempotency-Key': [] }],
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
            schema: { type: 'string' },
          },
        ],
        responses: {
          '200': { description: 'Sugestão + catalogStatus + meta CRC' },
          '400': { description: 'IDEMPOTENCY_KEY_REQUIRED | VALIDATION_FAILED' },
          '402': { description: 'AI_CREDITS_INSUFFICIENT' },
          '403': { description: 'Escopo / TENANT_PAST_DUE' },
          '404': { description: 'CLIENT_NOT_FOUND' },
          '409': { description: 'IDEMPOTENCY_KEY_REUSED' },
          '425': { description: 'IDEMPOTENCY_REQUEST_IN_PROGRESS' },
        },
      },
    },
  };

  return document;
}

export function setupPublicApiOpenApi(app: INestApplication): void {
  const document = buildPublicApiOpenApiDocument(app);
  // Com globalPrefix `api`, paths relativos ao prefixo: /api/docs e /api/docs-json.
  SwaggerModule.setup('docs', app, document, {
    jsonDocumentUrl: 'docs-json',
  });
}
