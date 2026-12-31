import type { FindingDetailsJson } from '@/lib/api/types-fiscal';

export type ComparativeRow = {
  field: string;
  declared: string;
  recalculated: string;
};

function asText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

/**
 * Extrai tabela Declarado vs. Recalculado a partir de `detailsJson`
 * (NCM, CST, cClassTrib, vBC, alíquotas/valores CBS/IBS, diffs e rejeição NT).
 */
export function buildComparativeRows(
  details: FindingDetailsJson | null | undefined,
): ComparativeRow[] {
  const root = asRecord(details) ?? {};
  const declared = asRecord(root.declared) ?? {};
  const recalculated = asRecord(root.recalculated) ?? {};

  const ncm = asText(root.ncm);
  const vBcDeclared = asText(declared.vBC ?? root.vBC);
  const vBcRecalc = asText(recalculated.vBC ?? root.vBC);

  return [
    { field: 'NCM', declared: ncm, recalculated: ncm },
    {
      field: 'CST',
      declared: asText(declared.cst),
      recalculated: asText(recalculated.cst),
    },
    {
      field: 'Classificação tributária',
      declared: asText(declared.cClassTrib),
      recalculated: asText(recalculated.cClassTrib),
    },
    {
      field: 'Base de cálculo',
      declared: vBcDeclared,
      recalculated: vBcRecalc,
    },
    {
      field: 'Alíquota CBS',
      declared: '—',
      recalculated: asText(recalculated.cbsRate),
    },
    {
      field: 'Alíquota IBS',
      declared: '—',
      recalculated: asText(recalculated.ibsRate),
    },
    {
      field: 'Valor CBS',
      declared: asText(declared.cbsBrl),
      recalculated: asText(recalculated.cbsBrl),
    },
    {
      field: 'Valor IBS',
      declared: asText(declared.ibsBrl),
      recalculated: asText(recalculated.ibsBrl),
    },
    {
      field: 'Diferença de CBS (R$)',
      declared: asText(root.diffCbsBrl),
      recalculated: asText(root.diffCbsBrl),
    },
    {
      field: 'Diferença de IBS (R$)',
      declared: asText(root.diffIbsBrl),
      recalculated: asText(root.diffIbsBrl),
    },
    {
      field: 'Risco (R$)',
      declared: asText(root.riskBrl),
      recalculated: asText(root.riskBrl),
    },
    {
      field: 'Código rejeição NT',
      declared: asText(root.rejectionCode),
      recalculated: asText(root.rejectionCode),
    },
  ];
}

export function parseFindingDetails(raw: unknown): FindingDetailsJson | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') return null;
  return raw as FindingDetailsJson;
}
