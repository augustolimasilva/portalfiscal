/** Lote travado: QUEUED/PROCESSING sem heartbeat há mais de 30 minutos. */
export const BATCH_STUCK_THRESHOLD_MS = 30 * 60 * 1000;

export type BatchReprocessEligibilityInput = {
  status: string;
  updatedAt: Date;
  r2ArchiveKey: string | null;
  now?: Date;
};

export type BatchReprocessEligibility =
  | { ok: true }
  | { ok: false; reason: 'NO_ARCHIVE' | 'NOT_ELIGIBLE' };

export function evaluateBatchReprocessEligibility(
  input: BatchReprocessEligibilityInput,
): BatchReprocessEligibility {
  if (!input.r2ArchiveKey) {
    return { ok: false, reason: 'NO_ARCHIVE' };
  }

  const now = input.now ?? new Date();
  if (input.status === 'FAILED' || input.status === 'PARTIAL_ERROR') {
    return { ok: true };
  }

  if (input.status === 'QUEUED' || input.status === 'PROCESSING') {
    const ageMs = now.getTime() - input.updatedAt.getTime();
    if (ageMs >= BATCH_STUCK_THRESHOLD_MS) {
      return { ok: true };
    }
    return { ok: false, reason: 'NOT_ELIGIBLE' };
  }

  return { ok: false, reason: 'NOT_ELIGIBLE' };
}

/** Fonte de processamento do worker a partir da chave do arquivo. */
export function resolveIngestSourceFromArchiveKey(
  archiveKey: string,
): 'UPLOAD_ZIP' | 'UPLOAD_XML' {
  return archiveKey.toLowerCase().endsWith('.xml')
    ? 'UPLOAD_XML'
    : 'UPLOAD_ZIP';
}
