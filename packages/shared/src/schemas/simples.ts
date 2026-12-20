import { z } from 'zod';

const decimalLikeSchema = z.union([z.string(), z.number()]).transform((value, ctx) => {
  const raw = typeof value === 'number' ? String(value) : value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Valor decimal inválido',
    });
    return z.NEVER;
  }
  return raw;
});

export const simplesPremisesSchema = z.object({
  faturamentoBrl: decimalLikeSchema,
  comprasComCreditoBrl: decimalLikeSchema,
  outrosCustosBrl: decimalLikeSchema,
  /** Alíquota efetiva do DAS — fração (0.073) ou percentual (7.30). */
  aliquotaEfetivaDas: decimalLikeSchema,
  pCbsSn: decimalLikeSchema,
  pIbsSn: decimalLikeSchema,
  /** Percentual de clientes PJ/B2B (0–100) ou fração (0–1). */
  percentualClientesB2b: decimalLikeSchema,
  tCbsRegular: decimalLikeSchema.optional(),
  tIbsRegular: decimalLikeSchema.optional(),
});

export const simplesCompareRequestSchema = z.object({
  clientId: z.string().uuid(),
  referenceYear: z.coerce.number().int().min(2026).max(2033).default(2027),
  premises: simplesPremisesSchema,
});

export type SimplesPremises = z.infer<typeof simplesPremisesSchema>;
export type SimplesCompareRequest = z.infer<typeof simplesCompareRequestSchema>;
