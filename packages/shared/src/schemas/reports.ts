import { z } from 'zod';

export const reportTypeSchema = z.enum([
  'APURACAO_ASSISTIDA_PDF',
  'PRECIFICACAO_2027_PDF',
  'PRECIFICACAO_2027_ERP_CSV',
  'PRECIFICACAO_2027_ERP_XLSX',
  'SIMPLES_VS_REGULAR_PDF',
]);

export const generateReportRequestSchema = z.object({
  clientId: z.string().uuid(),
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'competence deve ser YYYY-MM'),
  type: reportTypeSchema,
  title: z.string().min(1).max(200).optional(),
  /** ID do batimento (obrigatório para APURACAO_ASSISTIDA_PDF). */
  reconciliationId: z.string().uuid().optional(),
  /** ID da simulação de precificação (PRECIFICACAO_2027_*). */
  pricingSimulationId: z.string().uuid().optional(),
  /** ID da simulação Simples vs Regular. */
  simplesSimulationId: z.string().uuid().optional(),
  /** Quando true, tenta gerar resumo executivo via IA (falha não bloqueia o PDF). */
  includeAiSummary: z.boolean().default(false),
});

export const listReportsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  clientId: z.string().uuid().optional(),
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  type: reportTypeSchema.optional(),
});

export type ReportTypeName = z.infer<typeof reportTypeSchema>;
export type GenerateReportRequest = z.infer<typeof generateReportRequestSchema>;
export type ListReportsQuery = z.infer<typeof listReportsQuerySchema>;
