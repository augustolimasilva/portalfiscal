import { z } from 'zod';

export const apiKeyScopeSchema = z.enum(
  ['audits:write', 'audits:read', 'classify:write'],
  {
    errorMap: () => ({ message: 'Escopo inválido' }),
  },
);

export const createApiKeyRequestSchema = z
  .object({
    name: z
      .string({ required_error: 'Campo obrigatório' })
      .trim()
      .min(1, 'Informe o nome da chave')
      .max(80, 'Nome deve ter no máximo 80 caracteres'),
    scopes: z
      .array(apiKeyScopeSchema, {
        required_error: 'Campo obrigatório',
        invalid_type_error: 'Escopos devem ser uma lista',
      })
      .min(1, 'Informe ao menos um escopo'),
  })
  .strict();

export const listApiKeysQuerySchema = z.object({
  page: z.coerce
    .number({ invalid_type_error: 'A página deve ser um número' })
    .int('A página deve ser um número inteiro')
    .min(1, 'A página deve ser no mínimo 1')
    .default(1),
  pageSize: z.coerce
    .number({ invalid_type_error: 'O tamanho da página deve ser um número' })
    .int('O tamanho da página deve ser um número inteiro')
    .min(1, 'O tamanho da página deve ser no mínimo 1')
    .max(100, 'O tamanho da página deve ser no máximo 100')
    .default(20),
});

export type ApiKeyScope = z.infer<typeof apiKeyScopeSchema>;
export type CreateApiKeyRequest = z.infer<typeof createApiKeyRequestSchema>;
export type ListApiKeysQuery = z.infer<typeof listApiKeysQuerySchema>;
