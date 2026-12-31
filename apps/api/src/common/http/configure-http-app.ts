import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';

/** Limite do body JSON (~14 MiB) para XML em utf8 na API pública (N2 / QA #67). */
export const HTTP_JSON_BODY_LIMIT = '14mb';

type BodyParserError = Error & {
  type?: string;
  status?: number;
  statusCode?: number;
  body?: unknown;
  expose?: boolean;
};

/**
 * Nest (`routes-resolver.mapExternalException`) converte `SyntaxError` com
 * `status === 400` em `BadRequestException(message)` e descarta `type`.
 * Reembrulhamos como `Error` comum mantendo `type`/`cause` para o filtro.
 */
function preserveBodyParserType(
  err: BodyParserError,
  next: NextFunction,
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
      cause: err,
    });
    next(preserved);
    return;
  }
  next(err);
}

function wrapParser(
  parser: (req: Request, res: Response, next: NextFunction) => void,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    parser(req, res, (err?: unknown) => {
      if (err) {
        preserveBodyParserType(err as BodyParserError, next);
        return;
      }
      next();
    });
  };
}

/**
 * Substitui o body-parser padrão do Nest por limites maiores, preservando
 * `entity.parse.failed` / `entity.too.large` para o `ApiExceptionFilter`.
 * Chamar com `bodyParser: false` no `NestFactory.create` / `createNestApplication`.
 */
export function configureHttpBodyParsers(app: NestExpressApplication): void {
  app.use(
    wrapParser(
      express.json({ limit: HTTP_JSON_BODY_LIMIT }) as (
        req: Request,
        res: Response,
        next: NextFunction,
      ) => void,
    ),
  );
  app.use(
    wrapParser(
      express.urlencoded({
        limit: HTTP_JSON_BODY_LIMIT,
        extended: true,
      }) as (req: Request, res: Response, next: NextFunction) => void,
    ),
  );
}
