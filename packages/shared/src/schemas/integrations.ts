import { z } from 'zod';

export const integrationProviderSchema = z.enum([
  'SIEG',
  'QIVE',
  'FOCUS_NFE',
  'NUVEM_FISCAL',
  'WHATSAPP_META',
]);

export const createIntegrationRequestSchema = z.object({
  provider: integrationProviderSchema,
  label: z.string().min(1).max(120),
  clientId: z.string().uuid().optional(),
  /** Credenciais em claro — cifradas no backend (AES-256-GCM); nunca retornadas. */
  credentials: z.record(z.string(), z.string()).refine(
    (obj) => Object.keys(obj).length > 0,
    'credentials não pode ser vazio',
  ),
});

export const listCaptureJobsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  clientId: z.string().uuid().optional(),
  credentialId: z.string().uuid().optional(),
});

export type IntegrationProviderName = z.infer<typeof integrationProviderSchema>;
export type CreateIntegrationRequest = z.infer<
  typeof createIntegrationRequestSchema
>;
export type ListCaptureJobsQuery = z.infer<typeof listCaptureJobsQuerySchema>;
