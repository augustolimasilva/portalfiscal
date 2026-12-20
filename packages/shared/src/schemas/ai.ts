import { z } from 'zod';

export const catalogApprovalStatusSchema = z.enum([
  'PENDING_AI',
  'AI_SUGGESTED',
  'APPROVED',
  'MANUAL_REVIEW',
]);

export const aiFeatureSchema = z.enum([
  'CLASSIFY_CCLASSTRIB',
  'EXPLAIN_FINDING',
  'REPORT_EXECUTIVE_SUMMARY',
  'PRICING_EXPLANATION',
]);

export const aiClassifyOutputSchema = z.object({
  chosenCst: z.string().min(1),
  chosenCclasstrib: z.string().min(1),
  confidence: z.number().int().min(0).max(100),
  legalBasisRef: z.string().min(1),
  explanationPtBr: z.string().max(400),
  needsManualReview: z.boolean(),
});

export const aiExplainFindingOutputSchema = z.object({
  plainExplanationPtBr: z.string().max(600),
  actionChecklist: z.array(z.string().min(1)).min(1).max(4),
  whatsappDraftPtBr: z.string().max(500),
  emailSubjectPtBr: z.string().max(120),
});

export const aiReportExecutiveSummaryOutputSchema = z.object({
  headline: z.string().max(140),
  paragraphs: z.array(z.string().min(1)).min(2).max(3),
  keyHighlights: z.array(z.string().min(1)).max(4),
});

export const aiPricingExplanationOutputSchema = z.object({
  categorySummaryPtBr: z.string().max(500),
  bulletPoints: z.array(z.string().min(1)).min(2).max(4),
});

export const listCatalogQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  clientId: z.string().uuid().optional(),
  ncm: z
    .string()
    .regex(/^\d{8}$/, 'ncm deve conter 8 dígitos')
    .optional(),
  status: catalogApprovalStatusSchema.optional(),
});

export const classifyCclasstribRequestSchema = z
  .object({
    clientId: z.string().uuid(),
    catalogId: z.string().uuid().optional(),
    catalogIds: z.array(z.string().uuid()).min(1).max(500).optional(),
    batch: z.boolean().optional().default(false),
    ncm: z
      .string()
      .regex(/^\d{8}$/)
      .optional(),
    cfop: z
      .string()
      .regex(/^\d{4}$/)
      .optional(),
    xProd: z.string().trim().min(1).max(500).optional(),
    cst: z.string().trim().max(6).optional(),
    cClassTrib: z.string().trim().max(12).optional(),
    competence: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.batch) {
      return;
    }
    if (value.catalogId) {
      return;
    }
    if (!value.ncm || !value.cfop || !value.xProd) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Informe catalogId ou o trio ncm, cfop e xProd para classificação unitária',
      });
    }
  });

export const approveCatalogSuggestionRequestSchema = z.object({
  approvedCst: z.string().trim().min(1).max(6),
  approvedCclasstrib: z.string().trim().min(1).max(12),
  comment: z.string().trim().max(500).optional(),
});

export const reportAggregatesSchema = z.object({
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  totalRiskBrl: z.string().optional(),
  invoicesAudited: z.number().int().nonnegative().optional(),
  criticalCount: z.number().int().nonnegative().optional(),
  openFindingsCount: z.number().int().nonnegative().optional(),
  calcCbsBrl: z.string().optional(),
  calcIbsBrl: z.string().optional(),
  extraNumbers: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

export const reportExecutiveSummaryRequestSchema = z.object({
  clientId: z.string().uuid().optional(),
  fiscalRuleVersionId: z.string().uuid().optional(),
  aggregates: reportAggregatesSchema.optional(),
});

export const pricingDeterministicValuesSchema = z.object({
  currentPriceBrl: z.string().optional(),
  newPriceBrl: z.string().optional(),
  variationPct: z.string().optional(),
  marginBrl: z.string().optional(),
  cbsBrl: z.string().optional(),
  ibsBrl: z.string().optional(),
  extraNumbers: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

export const pricingExplainRequestSchema = z.object({
  clientId: z.string().uuid().optional(),
  category: z.string().trim().max(200).optional(),
  fiscalRuleVersionId: z.string().uuid().optional(),
  deterministicValues: pricingDeterministicValuesSchema.optional(),
});

export type CatalogApprovalStatus = z.infer<typeof catalogApprovalStatusSchema>;
export type AiFeatureName = z.infer<typeof aiFeatureSchema>;
export type AiClassifyOutput = z.infer<typeof aiClassifyOutputSchema>;
export type AiExplainFindingOutput = z.infer<
  typeof aiExplainFindingOutputSchema
>;
export type AiReportExecutiveSummaryOutput = z.infer<
  typeof aiReportExecutiveSummaryOutputSchema
>;
export type AiPricingExplanationOutput = z.infer<
  typeof aiPricingExplanationOutputSchema
>;
export type ListCatalogQuery = z.infer<typeof listCatalogQuerySchema>;
export type ClassifyCclasstribRequest = z.infer<
  typeof classifyCclasstribRequestSchema
>;
export type ApproveCatalogSuggestionRequest = z.infer<
  typeof approveCatalogSuggestionRequestSchema
>;
export type ReportExecutiveSummaryRequest = z.infer<
  typeof reportExecutiveSummaryRequestSchema
>;
export type PricingExplainRequest = z.infer<typeof pricingExplainRequestSchema>;
export type ReportAggregates = z.infer<typeof reportAggregatesSchema>;
export type PricingDeterministicValues = z.infer<
  typeof pricingDeterministicValuesSchema
>;
