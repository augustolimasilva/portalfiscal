import { createHash } from 'node:crypto';

/**
 * Normaliza descrição de produto para cache determinístico:
 * lowercase, sem acentos, sem pontuação, sem lotes/séries, espaços únicos.
 */
export function normalizeText(input: string): string {
  let value = input.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  value = value.replace(
    /\b(?:lote|lot|serial|serie|s\/n|sn)\s*[:#-]?\s*[a-z0-9._/-]+\b/gi,
    ' ',
  );
  value = value.replace(/\b\d{5,}\b/g, ' ');
  value = value.replace(/[^\p{L}\p{N}\s]/gu, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  return value;
}

export function buildClassificationCacheHash(input: {
  ncm: string;
  xProd: string;
  cfop: string;
  fiscalRuleVersionId: string;
}): string {
  const material = `${input.ncm}|${normalizeText(input.xProd)}|${input.cfop}|${input.fiscalRuleVersionId}`;
  return createHash('sha256').update(material).digest('hex');
}
