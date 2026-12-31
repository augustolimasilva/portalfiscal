import { z } from 'zod';

import { aiClassifyOutputSchema } from './ai';
import { fiscalDisclaimerMetaSchema, semaphoreSchema } from './pareto';

export const competenceMonthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'competence deve ser YYYY-MM');

export const publicAuditXmlJsonSchema = z
  .object({
    xmlUtf8: z
      .string({ required_error: 'Campo obrigatório' })
      .min(1, 'Informe o XML'),
    competence: competenceMonthSchema.optional(),
    clientCnpj: z
      .string()
      .regex(/^\d{14}$/, 'CNPJ deve conter 14 dígitos')
      .optional(),
  })
  .strict();

export const publicCreateBatchFieldsSchema = z
  .object({
    clientCnpj: z
      .string({ required_error: 'Campo obrigatório' })
      .regex(/^\d{14}$/, 'CNPJ deve conter 14 dígitos'),
    competence: competenceMonthSchema,
  })
  .strict();

export const publicRiskSummaryQuerySchema = z.object({
  competence: competenceMonthSchema,
});

export const publicClassifyRequestSchema = z
  .object({
    clientCnpj: z
      .string({ required_error: 'Campo obrigatório' })
      .regex(/^\d{14}$/, 'CNPJ deve conter 14 dígitos'),
    ncm: z
      .string({ required_error: 'Campo obrigatório' })
      .regex(/^\d{8}$/, 'ncm deve conter 8 dígitos'),
    cfop: z
      .string({ required_error: 'Campo obrigatório' })
      .regex(/^\d{4}$/, 'cfop deve conter 4 dígitos'),
    xProd: z
      .string({ required_error: 'Campo obrigatório' })
      .trim()
      .min(1, 'Informe a descrição do produto')
      .max(500, 'Descrição deve ter no máximo 500 caracteres'),
    cst: z.string().trim().max(6).optional(),
    cClassTrib: z.string().trim().max(12).optional(),
    competence: competenceMonthSchema.optional(),
  })
  .strict();

export const publicAuditXmlResponseSchema = z.object({
  accessKey44: z.string(),
  docType: z.enum(['NFE', 'NFCE', 'NFSE']),
  xsdValid: z.boolean(),
  calcCbsBrl: z.string(),
  calcIbsBrl: z.string(),
  rtcLatencyMs: z.number().int(),
  findings: z.array(
    z.object({
      code: z.string(),
      severity: z.string(),
      riskBrl: z.string(),
      title: z.string(),
      legalBasisRef: z.string(),
      legalBasisText: z.string(),
      itemNumber: z.number().int().optional(),
    }),
  ),
  persisted: z.literal(false),
  meta: fiscalDisclaimerMetaSchema,
});

export const publicCreateBatchResponseSchema = z.object({
  batchId: z.string().uuid(),
  status: z.literal('QUEUED'),
  clientId: z.string().uuid(),
  competence: competenceMonthSchema,
  statusUrl: z.string(),
  meta: fiscalDisclaimerMetaSchema,
});

export const publicBatchStatusResponseSchema = z.object({
  batchId: z.string().uuid(),
  status: z.string(),
  source: z.literal('PUBLIC_API'),
  competence: competenceMonthSchema,
  clientCnpj: z.string().nullable(),
  totalFiles: z.number().int(),
  processedFiles: z.number().int(),
  failedFiles: z.number().int(),
  avgRtcLatencyMs: z.number().int().nullable(),
  errorSummary: z.string().nullable(),
  summary: z
    .object({
      totalRiskBrl: z.string(),
      findingsCount: z.number().int(),
      criticalCount: z.number().int(),
    })
    .nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  meta: fiscalDisclaimerMetaSchema,
});

export const publicClientRiskSummaryResponseSchema = z.object({
  cnpj: z.string(),
  razaoSocial: z.string(),
  competence: competenceMonthSchema,
  totalRiskBrl: z.string(),
  totalInvoicesAudited: z.number().int(),
  criticalCount: z.number().int(),
  openFindingsCount: z.number().int(),
  semaphore: semaphoreSchema,
  topFindings: z.array(
    z.object({
      id: z.string().uuid(),
      code: z.string(),
      severity: z.string(),
      riskBrl: z.string(),
      legalBasisRef: z.string(),
      status: z.string(),
    }),
  ),
  meta: fiscalDisclaimerMetaSchema,
});

export const publicClassifyResponseSchema = aiClassifyOutputSchema.extend({
  catalogId: z.string().uuid(),
  catalogStatus: z.enum(['AI_SUGGESTED', 'MANUAL_REVIEW', 'APPROVED']),
  meta: fiscalDisclaimerMetaSchema,
});

export type PublicAuditXmlJson = z.infer<typeof publicAuditXmlJsonSchema>;
export type PublicCreateBatchFields = z.infer<
  typeof publicCreateBatchFieldsSchema
>;
export type PublicRiskSummaryQuery = z.infer<
  typeof publicRiskSummaryQuerySchema
>;
export type PublicClassifyRequest = z.infer<typeof publicClassifyRequestSchema>;
