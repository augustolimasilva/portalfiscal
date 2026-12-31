import type { NestExpressApplication } from '@nestjs/platform-express';

/** Limite do body JSON (~14 MiB) para XML em utf8 na API pública (N2 / QA #67). */
export const HTTP_JSON_BODY_LIMIT = '14mb';

/**
 * Substitui o body-parser padrão do Nest por limites maiores.
 * Chamar com `bodyParser: false` no `NestFactory.create` / `createNestApplication`.
 */
export function configureHttpBodyParsers(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: HTTP_JSON_BODY_LIMIT });
  app.useBodyParser('urlencoded', {
    limit: HTTP_JSON_BODY_LIMIT,
    extended: true,
  });
}
