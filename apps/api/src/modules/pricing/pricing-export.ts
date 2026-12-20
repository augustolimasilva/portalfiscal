import ExcelJS from 'exceljs';

export const PRICING_EXPORT_COLUMNS = [
  'cnpj',
  'codigo_produto',
  'descricao',
  'ncm',
  'cclasstrib',
  'preco_atual_brl',
  'tributos_atuais_por_dentro_pct',
  'custo_liquido_brl',
  'despesa_fixa_brl',
  'margem_alvo_brl',
  'preco_base_2027_brl',
  'cbs_2027_brl',
  'ibs_2027_brl',
  'preco_final_2027_brl',
  'variacao_preco_pct',
  'versao_regra_fiscal',
  'status_aprovacao_crc',
] as const;

export type PricingExportRow = Record<
  (typeof PRICING_EXPORT_COLUMNS)[number],
  string
>;

const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);
const FINITE_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

/**
 * Neutraliza injeção de fórmula em planilhas (CSV/XLSX).
 * Números decimais finitos (ex.: `-3.64`) permanecem numéricos.
 */
export function neutralizeSpreadsheetCell(value: string): string {
  if (isFiniteDecimalNumber(value)) {
    return value;
  }
  const firstNonSpace = value.replace(/^ +/, '')[0];
  if (firstNonSpace !== undefined && FORMULA_PREFIXES.has(firstNonSpace)) {
    return `'${value}`;
  }
  return value;
}

function isFiniteDecimalNumber(value: string): boolean {
  const trimmed = value.trim();
  return FINITE_DECIMAL_RE.test(trimmed) && Number.isFinite(Number(trimmed));
}

export function toCsv(rows: PricingExportRow[]): string {
  const header = PRICING_EXPORT_COLUMNS.join(';');
  const lines = rows.map((row) =>
    PRICING_EXPORT_COLUMNS.map((col) =>
      escapeCsv(neutralizeSpreadsheetCell(row[col] ?? '')),
    ).join(';'),
  );
  return [header, ...lines].join('\n');
}

export async function toXlsx(rows: PricingExportRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('precificacao_2027');
  sheet.addRow([...PRICING_EXPORT_COLUMNS]);
  for (const row of rows) {
    sheet.addRow(
      PRICING_EXPORT_COLUMNS.map((col) =>
        neutralizeSpreadsheetCell(row[col] ?? ''),
      ),
    );
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

function escapeCsv(value: string): string {
  if (/[;"\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
