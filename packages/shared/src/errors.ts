import { z } from 'zod';

/**
 * Envelope padrão de erro HTTP do backend.
 * Fonte: `.cursor/rules/01-architecture.mdc` (seção 2).
 */
export const errorEnvelopeSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  details: z.unknown().optional(),
  correlationId: z.string().min(1),
});

export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

export function createErrorEnvelope(input: {
  code: string;
  message: string;
  correlationId: string;
  details?: unknown;
}): ErrorEnvelope {
  return errorEnvelopeSchema.parse(input);
}
