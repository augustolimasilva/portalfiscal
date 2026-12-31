import { z } from 'zod';

export const billingTypeSchema = z.enum(['PIX', 'BOLETO', 'CREDIT_CARD']);

export const checkoutBillingRequestSchema = z
  .object({
    planCode: z.string().min(1).max(64),
    billingType: billingTypeSchema,
  })
  .strict();

/** Override de cotas do tenant (`tenants.limit_overrides_json`). */
export const tenantLimitOverridesSchema = z
  .object({
    maxClients: z.number().int().min(0).optional(),
    maxXmlsMonth: z.number().int().min(0).optional(),
    maxAiCredits: z.number().int().min(0).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.maxClients !== undefined ||
      value.maxXmlsMonth !== undefined ||
      value.maxAiCredits !== undefined,
    { message: 'Informe ao menos um limite para override' },
  );

export const setTenantLimitOverridesRequestSchema = z
  .object({
    limits: tenantLimitOverridesSchema.nullable(),
    reason: z.string().trim().min(10).max(500),
  })
  .strict();

export type CheckoutBillingRequest = z.infer<typeof checkoutBillingRequestSchema>;
export type BillingType = z.infer<typeof billingTypeSchema>;
export type TenantLimitOverrides = z.infer<typeof tenantLimitOverridesSchema>;
export type SetTenantLimitOverridesRequest = z.infer<
  typeof setTenantLimitOverridesRequestSchema
>;
