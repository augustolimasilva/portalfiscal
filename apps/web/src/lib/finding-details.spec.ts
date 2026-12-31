import { describe, expect, it } from 'vitest';

import { buildComparativeRows } from './finding-details';

describe('finding-details (#21)', () => {
  it('monta tabela Declarado vs Recalculado a partir de detailsJson', () => {
    const rows = buildComparativeRows({
      ncm: '22030000',
      declared: {
        cst: '000',
        cClassTrib: '000001',
        cbsBrl: '9.00',
        ibsBrl: '1.00',
        vBC: '100.00',
      },
      recalculated: {
        cbsBrl: '10.00',
        ibsBrl: '2.00',
        cbsRate: '0.9',
        ibsRate: '0.1',
      },
      diffCbsBrl: '1.00',
      diffIbsBrl: '1.00',
      riskBrl: '2.00',
      rejectionCode: 'UB35-10',
    });

    const byField = Object.fromEntries(rows.map((row) => [row.field, row]));
    expect(byField.NCM?.declared).toBe('22030000');
    expect(byField.CST?.declared).toBe('000');
    expect(byField['Classificação tributária']?.declared).toBe('000001');
    expect(byField['Base de cálculo']?.declared).toBe('100.00');
    expect(byField['Valor CBS']?.recalculated).toBe('10.00');
    expect(byField['Diferença de CBS (R$)']?.declared).toBe('1.00');
    expect(byField['Risco (R$)']?.declared).toBe('2.00');
    expect(byField['Código rejeição NT']?.declared).toBe('UB35-10');
    expect(rows.some((row) => /diffCbsBrl|riskBrl|vBC|cClassTrib/.test(row.field))).toBe(
      false,
    );
  });
});
