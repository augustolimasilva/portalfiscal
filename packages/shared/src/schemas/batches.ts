import { z } from 'zod';

export const batchStatusSchema = z.enum([
  'QUEUED',
  'PROCESSING',
  'COMPLETED',
  'PARTIAL_ERROR',
  'FAILED',
]);

export const batchSourceSchema = z.enum([
  'UPLOAD_ZIP',
  'UPLOAD_XML',
  'SIEG',
  'QIVE',
  'FOCUS_NFE',
  'NUVEM_FISCAL',
  'PUBLIC_API',
]);

export type BatchSource = z.infer<typeof batchSourceSchema>;

export const uploadBatchFieldsSchema = z.object({
  clientId: z.string().uuid(),
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'competence deve ser YYYY-MM'),
});

export const uploadBatchResponseSchema = z.object({
  batchId: z.string().uuid(),
  status: z.literal('QUEUED'),
  clientId: z.string().uuid(),
  competence: z.string(),
  eventsUrl: z.string(),
});

export const batchProgressEventSchema = z.object({
  batchId: z.string().uuid(),
  status: batchStatusSchema,
  processedFiles: z.number().int().nonnegative(),
  totalFiles: z.number().int().nonnegative(),
  failedFiles: z.number().int().nonnegative(),
  percent: z.number().min(0).max(100),
});

export const listBatchesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  clientId: z.string().uuid().optional(),
  competence: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  status: batchStatusSchema.optional(),
});

export type UploadBatchFields = z.infer<typeof uploadBatchFieldsSchema>;
export type UploadBatchResponse = z.infer<typeof uploadBatchResponseSchema>;
export type BatchProgressEvent = z.infer<typeof batchProgressEventSchema>;
export type ListBatchesQuery = z.infer<typeof listBatchesQuerySchema>;
