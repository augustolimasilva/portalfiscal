import { z } from 'zod';

import { CRC_DISCLAIMER } from '../constants';
import { paginationQuerySchema } from './clients';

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

export const pricingRateProfileSchema = z.enum([
  'STANDARD',
  'REDUCTION_60',
  'CUSTOM',
]);

export const pricingScenarioSchema = z.enum([
  'PRESERVE_MARGIN',
  'KEEP_PRICE',
]);

export const pricingItemInputSchema = z.object({
  codigoProduto: z.string().trim().min(1).max(60).optional(),
  descricao: z.string().trim().min(1).max(240).optional(),
  ncm: z
    .string()
    .regex(/^\d{8}$/, 'NCM deve conter 8 dígitos')
    .optional(),
  cfop: z
    .string()
    .regex(/^\d{4}$/, 'CFOP deve conter 4 dígitos')
    .optional(),
  cClassTrib: z.string().trim().min(1).max(12).optional(),
  cst: z.string().trim().min(1).max(6).optional(),
  /** Preço de venda atual (R$). */
  pAtual: decimalLikeSchema,
  /** PIS/COFINS por dentro — fração (0.0925) ou percentual (9.25). */
  tPc: decimalLikeSchema,
  /** ICMS/ISS por dentro — fração ou percentual. */
  tIcms: decimalLikeSchema,
  cCompraBruto: decimalLikeSchema,
  credAtualPct: decimalLikeSchema,
  /** Custos/despesas fixas em R$ alocados ao item. */
  cf: decimalLikeSchema.optional(),
  cfPct: decimalLikeSchema.optional(),
  mAlvo: decimalLikeSchema.optional(),
  tIcms2027: decimalLikeSchema.optional(),
  tCbs2027: decimalLikeSchema.optional(),
  tIbs2027: decimalLikeSchema.optional(),
  cLiq2027: decimalLikeSchema.optional(),
  rateProfile: pricingRateProfileSchema.optional(),
});

export const pricingSimulateRequestSchema = z.object({
  clientId: z.string().uuid(),
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'competence deve ser YYYY-MM'),
  title: z.string().trim().min(1).max(200).optional(),
  scenario: pricingScenarioSchema.optional().default('PRESERVE_MARGIN'),
  rateProfile: pricingRateProfileSchema.optional().default('STANDARD'),
  tCbs2027: decimalLikeSchema.optional(),
  tIbs2027: decimalLikeSchema.optional(),
  items: z.array(pricingItemInputSchema).min(1).max(500),
  fixedCosts: z
    .object({
      mode: z.enum(['BRL', 'PCT']).optional(),
      value: decimalLikeSchema.optional(),
    })
    .optional(),
});

export const pricingSimulationsQuerySchema = paginationQuerySchema.extend({
  clientId: z.string().uuid().optional(),
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});

export const pricingExportQuerySchema = z.object({
  format: z.enum(['csv', 'xlsx', 'pdf']).default('csv'),
});

export const pricingDisclaimerMetaSchema = z.object({
  fiscalRuleVersionId: z.string().uuid(),
  rtcRegularVersion: z.string(),
  disclaimer: z.string().default(CRC_DISCLAIMER),
});

export type PricingRateProfile = z.infer<typeof pricingRateProfileSchema>;
export type PricingScenario = z.infer<typeof pricingScenarioSchema>;
export type PricingItemInput = z.infer<typeof pricingItemInputSchema>;
export type PricingSimulateRequest = z.infer<typeof pricingSimulateRequestSchema>;
export type PricingSimulationsQuery = z.infer<
  typeof pricingSimulationsQuerySchema
>;
export type PricingExportQuery = z.infer<typeof pricingExportQuerySchema>;
