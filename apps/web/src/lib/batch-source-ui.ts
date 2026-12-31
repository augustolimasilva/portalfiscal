/** Rótulos de origem do lote em linguagem de contador (CA-71.35). */

const BATCH_SOURCE_LABELS: Record<string, string> = {
  UPLOAD_ZIP: 'Envio de arquivo ZIP',
  UPLOAD_XML: 'Envio de XML avulso',
  SIEG: 'Captura automática SIEG',
  QIVE: 'Captura automática Qive',
  FOCUS_NFE: 'Captura automática Focus NFe',
  NUVEM_FISCAL: 'Captura automática Nuvem Fiscal',
  PUBLIC_API: 'Envio pela API pública',
};

export function batchSourceLabel(source: string | null | undefined): string {
  if (source == null || source.trim() === '') {
    return 'Origem não informada';
  }
  return BATCH_SOURCE_LABELS[source] ?? 'Origem não informada';
}

export function batchSourceDisplay(source: string | null | undefined): string {
  return `Origem: ${batchSourceLabel(source)}`;
}
