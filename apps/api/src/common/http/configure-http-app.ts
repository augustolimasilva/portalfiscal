import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';

/** Limite padrão do body JSON/urlencoded (anti-DoS). */
export const HTTP_JSON_BODY_LIMIT_DEFAULT = '100kb';

/** Limite ampliado só para `POST /api/v1/audits/xml` (xmlUtf8 até ~10 MiB + overhead). */
export const HTTP_JSON_BODY_LIMIT_PUBLIC_XML = '14mb';

/** @deprecated use HTTP_JSON_BODY_LIMIT_PUBLIC_XML / DEFAULT */
export const HTTP_JSON_BODY_LIMIT = HTTP_JSON_BODY_LIMIT_PUBLIC_XML;

export const PUBLIC_XML_AUDIT_PATH = '/api/v1/audits/xml';

export type BodyLimitKind = 'public-xml' | 'default';

type BodyParserError = Error & {
  type?: string;
  status?: number;
  statusCode?: number;
  body?: unknown;
  expose?: boolean;
  bodyLimitKind?: BodyLimitKind;
};

export function isPublicXmlAuditJsonRoute(req: {
  method?: string;
  path?: string;
  originalUrl?: string;
  url?: string;
}): boolean {
  if ((req.method ?? 'GET').toUpperCase() !== 'POST') {
    return false;
  }
  const raw = req.path ?? req.originalUrl ?? req.url ?? '';
  const pathOnly = raw.split('?')[0] ?? '';
  return (
    pathOnly === PUBLIC_XML_AUDIT_PATH ||
    pathOnly.endsWith(PUBLIC_XML_AUDIT_PATH)
  );
}

/**
 * Nest (`routes-resolver.mapExternalException`) converte `SyntaxError` com
 * `status === 400` em `BadRequestException(message)` e descarta `type`.
 * Reembrulhamos como `Error` comum mantendo `type`/`cause` para o filtro.
 */
function preserveBodyParserType(
  err: BodyParserError,
  next: NextFunction,
  bodyLimitKind: BodyLimitKind,
): void {
  if (
    err.type === 'entity.parse.failed' ||
    err.type === 'entity.too.large'
  ) {
    const preserved = Object.assign(new Error(err.message), {
      type: err.type,
      status: err.status ?? err.statusCode,
      statusCode: err.statusCode ?? err.status,
      body: err.body,
      expose: err.expose,
      bodyLimitKind,
      cause: err,
    });
    next(preserved);
    return;
  }
  next(err);
}

function wrapParser(
  parser: (req: Request, res: Response, next: NextFunction) => void,
  bodyLimitKind: BodyLimitKind,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    parser(req, res, (err?: unknown) => {
      if (err) {
        preserveBodyParserType(err as BodyParserError, next, bodyLimitKind);
        return;
      }
      next();
    });
  };
}

/**
 * Body parsers com limite padrão 100 KiB; 14 MiB somente em
 * `POST /api/v1/audits/xml` (JSON). Preserva `entity.parse.failed` /
 * `entity.too.large` para o `ApiExceptionFilter`.
 * Chamar com `bodyParser: false` no `NestFactory.create`.
 */
export function configureHttpBodyParsers(app: NestExpressApplication): void {
  const jsonPublicXml = wrapParser(
    express.json({ limit: HTTP_JSON_BODY_LIMIT_PUBLIC_XML }) as (
      req: Request,
      res: Response,
      next: NextFunction,
    ) => void,
    'public-xml',
  );
  const jsonDefault = wrapParser(
    express.json({ limit: HTTP_JSON_BODY_LIMIT_DEFAULT }) as (
      req: Request,
      res: Response,
      next: NextFunction,
    ) => void,
    'default',
  );
  const urlencodedDefault = wrapParser(
    express.urlencoded({
      limit: HTTP_JSON_BODY_LIMIT_DEFAULT,
      extended: true,
    }) as (req: Request, res: Response, next: NextFunction) => void,
    'default',
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (isPublicXmlAuditJsonRoute(req)) {
      jsonPublicXml(req, res, next);
      return;
    }
    jsonDefault(req, res, next);
  });
  app.use(urlencodedDefault);
}
