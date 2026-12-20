import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import {
  neutralizeSpreadsheetCell,
  toCsv,
  toXlsx,
  type PricingExportRow,
} from './pricing-export';

function baseRow(overrides: Partial<PricingExportRow> = {}): PricingExportRow {
  return {
    cnpj: '11222333000181',
    codigo_produto: 'SKU-1',
    descricao: 'Cerveja Pilsen',
    ncm: '22030000',
    cclasstrib: '000001',
    preco_atual_brl: '100.00',
    tributos_atuais_por_dentro_pct: '27.25',
    custo_liquido_brl: '50.00',
    despesa_fixa_brl: '16.38',
    margem_alvo_brl: '20.00',
    preco_base_2027_brl: '88.72',
    cbs_2027_brl: '7.57',
    ibs_2027_brl: '0.07',
    preco_final_2027_brl: '96.36',
    variacao_preco_pct: '-3.64',
    versao_regra_fiscal: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    status_aprovacao_crc: 'PENDENTE',
    ...overrides,
  };
}

describe('pricing export formula injection', () => {
  it('preserva variação decimal negativa e neutraliza prefixos de fórmula', () => {
    expect(neutralizeSpreadsheetCell('-3.64')).toBe('-3.64');
    expect(neutralizeSpreadsheetCell('=CMD()')).toBe("'=CMD()");
    expect(neutralizeSpreadsheetCell('+1+1')).toBe("'+1+1");
    expect(neutralizeSpreadsheetCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(neutralizeSpreadsheetCell('  =1+1')).toBe("'  =1+1");
    expect(neutralizeSpreadsheetCell('\t=1+1')).toBe("'\t=1+1");
    expect(neutralizeSpreadsheetCell('\r=1+1')).toBe("'\r=1+1");
    expect(neutralizeSpreadsheetCell('-1+1')).toBe("'-1+1");
  });

  it('CSV neutraliza descricao/codigo maliciosos e escapa CR', () => {
    const csv = toCsv([
      baseRow({
        codigo_produto: '=HYPERLINK("http://evil")',
        descricao: '+cmd|/c calc',
        variacao_preco_pct: '-3.64',
      }),
      baseRow({
        descricao: 'linha\rquebrada',
      }),
    ]);

    expect(csv).toContain(`;"'=HYPERLINK(""http://evil"")";`);
    expect(csv).toContain("'+cmd|/c calc");
    expect(csv).toContain(';-3.64;');
    expect(csv).toContain('"linha\rquebrada"');
    expect(csv).not.toContain(';=HYPERLINK');
    expect(csv).not.toContain(';+cmd');
  });

  it('XLSX grava células neutralizadas e mantém -3.64', async () => {
    const buffer = await toXlsx([
      baseRow({
        descricao: '=1+1',
        codigo_produto: '@SUM(A1)',
        variacao_preco_pct: '-3.64',
      }),
    ]);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
    const sheet = workbook.getWorksheet('precificacao_2027');
    expect(sheet).toBeDefined();
    const data = sheet?.getRow(2);
    expect(String(data?.getCell(2).value)).toBe("'@SUM(A1)");
    expect(String(data?.getCell(3).value)).toBe("'=1+1");
    expect(String(data?.getCell(15).value)).toBe('-3.64');
  });
});
