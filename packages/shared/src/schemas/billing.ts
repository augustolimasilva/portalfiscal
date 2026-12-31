import { z } from 'zod';

export const billingTypeSchema = z.enum(['PIX', 'BOLETO', 'CREDIT_CARD']);

export const checkoutBillingRequestSchema = z
  .object({
    planCode: z.string().min(1).max(64),
    billingType: billingTypeSchema,
  })
  .strict();

export type CheckoutBillingRequest = z.infer<typeof checkoutBillingRequestSchema>;
export type BillingType = z.infer<typeof billingTypeSchema>;
