import { z } from 'zod';

export const apiKeyScopeSchema = z.enum([
  'audits:write',
  'audits:read',
  'classify:write',
]);

export const createApiKeyRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(apiKeyScopeSchema).min(1),
  })
  .strict();

export const listApiKeysQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export type ApiKeyScope = z.infer<typeof apiKeyScopeSchema>;
export type CreateApiKeyRequest = z.infer<typeof createApiKeyRequestSchema>;
export type ListApiKeysQuery = z.infer<typeof listApiKeysQuerySchema>;
