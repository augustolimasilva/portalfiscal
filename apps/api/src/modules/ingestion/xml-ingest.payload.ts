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
   * Formato legado (pré-#53). Só decide extração quando `container` está ausente.
   */
  source?: string;
};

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
