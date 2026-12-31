import { z } from 'zod';

import { batchSourceSchema, batchStatusSchema } from './batches';
import { paginationQuerySchema } from './clients';
import { tenantLimitOverridesSchema } from './billing';

export const adminTenantStatusSchema = z.enum([
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'SUSPENDED',
  'CANCELED',
]);

export const adminPatchTenantPlanRequestSchema = z
  .object({
    planCode: z.string().min(1).max(64).optional(),
    limits: tenantLimitOverridesSchema.nullable().optional(),
    trialEndsAt: z.string().datetime({ offset: true }).optional(),
    status: z
      .enum(['SUSPENDED', 'ACTIVE', 'PAST_DUE', 'TRIAL'])
      .optional(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict()
  .refine(
    (value) =>
      value.planCode !== undefined ||
      value.limits !== undefined ||
      value.trialEndsAt !== undefined ||
      value.status !== undefined,
    { message: 'Informe ao menos um campo além de reason' },
  );

export const adminListTenantsQuerySchema = paginationQuerySchema
  .extend({
    search: z.string().trim().min(1).max(120).optional(),
    status: adminTenantStatusSchema.optional(),
  })
  .strict();

export const adminListPlansQuerySchema = z
  .object({
    includeInactive: z
      .union([z.literal('true'), z.literal('false'), z.boolean()])
      .optional()
      .transform((value) => {
        if (value === undefined) return true;
        if (typeof value === 'boolean') return value;
        return value === 'true';
      }),
  })
  .strict();

export const adminCreatePlanRequestSchema = z
  .object({
    code: z
      .string()
      .regex(
        /^[a-z0-9][a-z0-9_-]{1,39}$/,
        'code deve ser slug minúsculo (2–40 chars)',
      ),
    name: z.string().trim().min(1).max(80),
    priceCents: z.number().int().min(0),
    maxClients: z.number().int().min(0),
    maxXmlsMonth: z.number().int().min(0),
    maxAiCredits: z.number().int().min(0),
    featuresJson: z.record(z.string(), z.unknown()).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const adminPatchPlanRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    priceCents: z.number().int().min(0).optional(),
    maxClients: z.number().int().min(0).optional(),
    maxXmlsMonth: z.number().int().min(0).optional(),
    maxAiCredits: z.number().int().min(0).optional(),
    featuresJson: z.record(z.string(), z.unknown()).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) => Object.keys(value).length > 0,
    { message: 'Informe ao menos um campo para atualizar' },
  );

export const adminEstablishmentsProcessingQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    tenantId: z.string().uuid().optional(),
    search: z.string().trim().min(1).max(120).optional(),
    source: batchSourceSchema.optional(),
    status: batchStatusSchema.optional(),
  })
  .strict();

export const adminEstablishmentErrorsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    scope: z.enum(['month', 'all']).default('month'),
  })
  .strict();

export const adminAuditLogsQuerySchema = paginationQuerySchema
  .extend({
    tenantId: z.string().uuid().optional(),
    actorType: z
      .enum(['TENANT_USER', 'PLATFORM_USER', 'API_KEY', 'SYSTEM'])
      .optional(),
    action: z.string().trim().min(1).max(120).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export type AdminPatchTenantPlanRequest = z.infer<
  typeof adminPatchTenantPlanRequestSchema
>;
export type AdminListTenantsQuery = z.infer<typeof adminListTenantsQuerySchema>;
export type AdminCreatePlanRequest = z.infer<typeof adminCreatePlanRequestSchema>;
export type AdminPatchPlanRequest = z.infer<typeof adminPatchPlanRequestSchema>;
export type AdminEstablishmentsProcessingQuery = z.infer<
  typeof adminEstablishmentsProcessingQuerySchema
>;
export type AdminEstablishmentErrorsQuery = z.infer<
  typeof adminEstablishmentErrorsQuerySchema
>;
export type AdminAuditLogsQuery = z.infer<typeof adminAuditLogsQuerySchema>;
