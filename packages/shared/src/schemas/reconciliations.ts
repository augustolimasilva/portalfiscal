import { z } from 'zod';

import { CRC_DISCLAIMER } from '../constants';
import { fiscalDisclaimerMetaSchema } from './pareto';

/** Valor monetário decimal não-negativo (número ou string numérica). */
export const moneyNonNegativeSchema = z
  .union([z.number(), z.string()])
  .superRefine((value, ctx) => {
    const raw = typeof value === 'number' ? String(value) : value.trim();
    if (!/^\d+(\.\d+)?$/.test(raw)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'valor monetário inválido; use decimal não-negativo (ex.: 10.00)',
      });
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'valor monetário deve ser >= 0',
      });
    }
  });

/** Item de débito/crédito da Apuração Assistida CBS (Receita). */
export const apuracaoCbsItemSchema = z.object({
  chave: z.string().min(1),
  cbs: z.object({
    apurado: moneyNonNegativeSchema,
  }),
  /** Códigos 30–34 = cancelamento → valor da Apuração = 0,00. */
  origem: z.union([z.number(), z.string()]).optional(),
  /** Timestamp ISO ou similar; chave repetida no mesmo PA usa a mais recente. */
  atualizacao: z.string().optional(),
  /** Ignorado no cruzamento — não usar para risco. */
  saldoDevedor: moneyNonNegativeSchema.optional(),
});

const apuracaoBaseSchema = z.object({
  /** Prefixo de 8 dígitos do CNPJ do estabelecimento. */
  ni: z.string().min(8),
  /** Período de apuração no formato oficial MM/AAAA. */
  pa: z.string().regex(/^\d{2}\/\d{4}$/, 'pa deve ser MM/AAAA'),
});

export const apuracaoCbsDebitosSchema = apuracaoBaseSchema
  .extend({
    debitos: z.array(apuracaoCbsItemSchema).min(1),
  })
  .strict()
  .superRefine((val, ctx) => {
    if ('creditos' in val) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'payload não pode misturar debitos e creditos',
        path: ['creditos'],
      });
    }
  });

export const apuracaoCbsCreditosSchema = apuracaoBaseSchema
  .extend({
    creditos: z.array(apuracaoCbsItemSchema).min(1),
  })
  .strict()
  .superRefine((val, ctx) => {
    if ('debitos' in val) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'payload não pode misturar debitos e creditos',
        path: ['debitos'],
      });
    }
  });

/**
 * Aceita somente retornos oficiais de débitos OU créditos (exclusivo).
 * Pagamentos, recolhimentos, mistura ou JSON fora desses schemas → 4xx.
 */
export const apuracaoCbsPayloadSchema = z
  .unknown()
  .superRefine((raw, ctx) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'payload da Apuração Assistida CBS inválido',
      });
      return;
    }
    const obj = raw as Record<string, unknown>;
    const hasDebitos = Array.isArray(obj.debitos);
    const hasCreditos = Array.isArray(obj.creditos);
    if (hasDebitos && hasCreditos) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'payload não pode misturar debitos e creditos',
      });
      return;
    }
    if (!hasDebitos && !hasCreditos) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'payload deve conter debitos ou creditos',
      });
    }
  })
  .pipe(
    z.union([apuracaoCbsDebitosSchema, apuracaoCbsCreditosSchema]),
  );

export const createCbsReconciliationRequestSchema = z.object({
  clientId: z.string().uuid(),
  /** Competência do batimento no sistema (YYYY-MM). Deve casar com `pa` convertido. */
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'competence deve ser YYYY-MM'),
  payload: apuracaoCbsPayloadSchema,
});

export const listReconciliationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  clientId: z.string().uuid().optional(),
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});

export const reconciliationStatusSchema = z.enum([
  'CONCILIADA',
  'DIVERGENTE',
  'AUSENTE_NO_SISTEMA',
]);

export const reconciliationRowSchema = z.object({
  chave: z.string(),
  status: reconciliationStatusSchema,
  apuradoCbsBrl: z.string(),
  declaradoCbsBrl: z.string().nullable(),
  diffBrl: z.string().nullable(),
  riskBrl: z.string(),
  reason: z.string().optional(),
  competenceSistema: z.string().nullable().optional(),
});

export type ApuracaoCbsPayload = z.infer<typeof apuracaoCbsPayloadSchema>;
export type CreateCbsReconciliationRequest = z.infer<
  typeof createCbsReconciliationRequestSchema
>;
export type ListReconciliationsQuery = z.infer<
  typeof listReconciliationsQuerySchema
>;
export type ReconciliationStatus = z.infer<typeof reconciliationStatusSchema>;

export { CRC_DISCLAIMER, fiscalDisclaimerMetaSchema };
