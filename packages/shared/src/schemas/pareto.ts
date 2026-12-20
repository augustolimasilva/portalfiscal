import { z } from 'zod';

import { CRC_DISCLAIMER } from '../constants';

export const semaphoreSchema = z.enum(['RED', 'AMBER', 'GREEN']);

export const findingStatusUpdateSchema = z.enum([
  'IN_REVIEW',
  'RESOLVED',
  'IGNORED',
]);

export const fiscalDisclaimerMetaSchema = z.object({
  fiscalRuleVersionId: z.string().uuid(),
  rtcRegularVersion: z.string(),
  cclasstribDate: z.string(),
  siscomexNcmDate: z.string(),
  disclaimer: z.string().default(CRC_DISCLAIMER),
});

export const paretoSummaryQuerySchema = z.object({
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'competence deve ser YYYY-MM'),
  clientId: z.string().uuid().optional(),
});

export const paretoFindingsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  clientId: z.string().uuid().optional(),
  status: z
    .enum(['OPEN', 'IN_REVIEW', 'MANUAL_REVIEW', 'RESOLVED', 'IGNORED'])
    .optional(),
  severity: z
    .enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'])
    .optional(),
});

export const updateFindingStatusRequestSchema = z.object({
  status: findingStatusUpdateSchema,
});

export type Semaphore = z.infer<typeof semaphoreSchema>;
export type FiscalDisclaimerMeta = z.infer<typeof fiscalDisclaimerMetaSchema>;
export type ParetoSummaryQuery = z.infer<typeof paretoSummaryQuerySchema>;
export type ParetoFindingsQuery = z.infer<typeof paretoFindingsQuerySchema>;
export type UpdateFindingStatusRequest = z.infer<
  typeof updateFindingStatusRequestSchema
>;
