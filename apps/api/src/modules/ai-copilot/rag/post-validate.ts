import type { AiClassifyOutput } from '@saas-fiscal/shared';

import type { ClassificationCandidate } from '../ai.types';
import { legalBasisExists } from './candidates';

export type ClassifyValidation =
  | { ok: true; output: AiClassifyOutput }
  | { ok: false; reason: string };

export function validateClassifyOutput(
  output: AiClassifyOutput | null,
  candidates: ClassificationCandidate[],
  legalBasisRefs: string[],
): ClassifyValidation {
  if (!output) {
    return { ok: false, reason: 'invalid_json_or_schema' };
  }
  if (output.needsManualReview) {
    return { ok: false, reason: 'needs_manual_review' };
  }
  const inCandidates = candidates.some(
    (candidate) =>
      candidate.cst === output.chosenCst &&
      candidate.cclasstrib === output.chosenCclasstrib,
  );
  if (!inCandidates) {
    return { ok: false, reason: 'candidate_mismatch' };
  }
  if (!legalBasisExists(output.legalBasisRef, legalBasisRefs)) {
    return { ok: false, reason: 'invalid_legal_basis' };
  }
  return { ok: true, output };
}
