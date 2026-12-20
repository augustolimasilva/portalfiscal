import { z } from 'zod';

export const taxRegimeSchema = z.enum([
  'SIMPLES_NACIONAL',
  'LUCRO_PRESUMIDO',
  'LUCRO_REAL',
  'MEI',
]);

export const establishmentTypeSchema = z.enum(['MATRIZ', 'FILIAL']);

export const createClientRequestSchema = z.object({
  cnpj: z.string().regex(/^\d{14}$/, 'CNPJ deve conter 14 dígitos numéricos'),
  razaoSocial: z.string().trim().min(2).max(200),
  nomeFantasia: z.string().trim().min(1).max(200).optional(),
  establishmentType: establishmentTypeSchema.optional().default('MATRIZ'),
  taxRegime: taxRegimeSchema,
  cnaePrincipal: z.string().trim().max(10).optional(),
  uf: z
    .string()
    .trim()
    .length(2)
    .optional(),
  contactName: z.string().trim().max(200).optional(),
  contactEmail: z.string().trim().email().max(320).optional(),
  contactWhatsapp: z.string().trim().max(30).optional(),
});

export const updateClientRequestSchema = createClientRequestSchema
  .omit({ cnpj: true })
  .partial();

export const assignClientRequestSchema = z.object({
  userId: z.string().uuid(),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sortBy: z.string().optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export type CreateClientRequest = z.infer<typeof createClientRequestSchema>;
export type UpdateClientRequest = z.infer<typeof updateClientRequestSchema>;
export type AssignClientRequest = z.infer<typeof assignClientRequestSchema>;
