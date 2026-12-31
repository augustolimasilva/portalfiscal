import {
  batchSourceSchema,
  type BatchSource,
} from '@saas-fiscal/shared';

export type XmlIngestContainer = 'ZIP' | 'XML';

/**
 * Payload do job BullMQ `xml-ingest`.
 *
 * Formato novo (#53): `container` decide a extração; `origin` é só diagnóstico/log.
 * Formato legado: `source` sem `container` (UPLOAD_XML → XML único; demais → ZIP).
 * A origem legível do histórico continua sendo `xml_batches.source` — este job
 * NUNCA sobrescreve essa coluna.
 */
export type XmlIngestJobData = {
  tenantId: string;
  batchId: string;
  clientId: string;
  competence: string;
  archiveKey: string;
  /** Formato novo: como extrair o arquivo. */
  container?: XmlIngestContainer;
  /** Formato novo: origem do lote (diagnóstico/log). */
  origin?: BatchSource;
  /**
   * true quando a cota XML já foi reservada na criação do lote (captura).
   * O worker não deve chamar `reserveXmlQuota` de novo (R3-B1 / Arq. 8.4).
   */
  quotaReserved?: boolean;
  /**
   * Job de captura que originou este lote. Quando presente, o status terminal
   * do lote (COMPLETED / FAILED) é espelhado em `capture_jobs` (R3-B1).
   */
  captureJobId?: string;
  /**
   * Formato legado (pré-#53). Só decide extração quando `container` está ausente.
   */
  source?: string;
  /** Contador no início do job — se o lote for reprocessado, o worker descarta o resultado. */
  reprocessCount?: number;
};

const CAPTURE_ORIGINS = new Set<BatchSource>([
  'SIEG',
  'QIVE',
  'FOCUS_NFE',
  'NUVEM_FISCAL',
]);

/** Origens de captura já reservam cota no capture-sync. */
export function xmlIngestQuotaAlreadyReserved(
  data: Pick<XmlIngestJobData, 'quotaReserved' | 'origin' | 'source'>,
): boolean {
  if (data.quotaReserved === true) return true;
  const origin = data.origin ?? data.source;
  return (
    typeof origin === 'string' &&
    CAPTURE_ORIGINS.has(origin as BatchSource)
  );
}

export type XmlIngestPayloadErrorCode =
  | 'INVALID_CONTAINER'
  | 'UNKNOWN_ORIGIN';

export class XmlIngestPayloadError extends Error {
  readonly code: XmlIngestPayloadErrorCode;

  constructor(message: string, code: XmlIngestPayloadErrorCode) {
    super(message);
    this.name = 'XmlIngestPayloadError';
    this.code = code;
  }
}

export type ResolvedXmlIngestExtraction = {
  container: XmlIngestContainer;
  /** Presente quando o job novo trouxe `origin`, ou no legado via `source`. */
  originForLog: string | undefined;
};

/**
 * Resolve como extrair o arquivo e valida payload novo.
 * Job antigo sem `container` mantém a regra pré-#53.
 * `container` inválido ou `origin` desconhecido falham de forma controlada
 * (nunca devem resultar em sobrescrita de `xml_batches.source`).
 */
export function resolveXmlIngestExtraction(
  data: Pick<XmlIngestJobData, 'container' | 'origin' | 'source'>,
): ResolvedXmlIngestExtraction {
  if (data.origin !== undefined) {
    const parsed = batchSourceSchema.safeParse(data.origin);
    if (!parsed.success) {
      throw new XmlIngestPayloadError(
        `origin desconhecido: ${String(data.origin)}`,
        'UNKNOWN_ORIGIN',
      );
    }
  }

  if (data.container !== undefined) {
    if (data.container !== 'ZIP' && data.container !== 'XML') {
      throw new XmlIngestPayloadError(
        `container inválido: ${String(data.container)}`,
        'INVALID_CONTAINER',
      );
    }
    return {
      container: data.container,
      originForLog: data.origin,
    };
  }

  // Legado: sem container — source === UPLOAD_XML → XML; qualquer outro → ZIP.
  const container: XmlIngestContainer =
    data.source === 'UPLOAD_XML' ? 'XML' : 'ZIP';
  return {
    container,
    originForLog: data.origin ?? data.source,
  };
}
