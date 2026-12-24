import { describe, expect, it } from 'vitest';

import { formatScalar } from './reports.service';
import { formatSavedScalar } from '../simples-sim/simples-sim.service';
import { renderWhiteLabelPdfDetailed } from './white-label-pdf';
import { CRC_DISCLAIMER } from '@saas-fiscal/shared';

describe('formatScalar (N2 — precisão de alíquotas)', () => {
  const rateCases: Array<[string, string | number]> = [
    ['pCbsSn', 0.015],
    ['pIbsSn', 0.001],
    ['tCbsRegular', 0.088],
    ['tIbsRegular', 0.001],
    ['aliquotaEfetivaDas', 0.073],
  ];

  it('preserva precisão das alíquotas (não aplica toFixed(2))', () => {
    for (const [key, value] of rateCases) {
      expect(formatScalar(value, key)).toBe(String(value));
      expect(formatSavedScalar(value, key)).toBe(String(value));
    }
  });

  it('arredonda apenas campos monetários BRL', () => {
    expect(formatScalar(10.004, 'resultadoBrl')).toBe('10.00');
    expect(formatScalar('15.5', 'dasBrl')).toBe('15.50');
    expect(formatSavedScalar(12.3, 'custoB2bBrl')).toBe('12.30');
  });

  it('PDF Simples contém as cinco alíquotas com precisão salva', async () => {
    const premises = {
      pCbsSn: 0.015,
      pIbsSn: 0.001,
      tCbsRegular: 0.088,
      tIbsRegular: 0.001,
      aliquotaEfetivaDas: 0.073,
      resultadoBrl: 100.5,
    };
    const bodyLines = Object.entries(premises).map(
      ([key, value]) => `${key}: ${formatScalar(value, key)}`,
    );
    const pdf = await renderWhiteLabelPdfDetailed({
      title: 'Simples vs. Regime Regular',
      tenantName: 'Escritorio',
      logoUrl: null,
      primaryColorHex: '#0F766E',
      fiscalRuleVersionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      competence: '2026',
      kpis: [],
      bodyLines,
      notices: [],
    });

    // PDFKit grava texto em hex TJ — reconstrói.
    const raw = pdf.buffer.toString('latin1');
    const parts: string[] = [];
    for (const m of raw.matchAll(/<([0-9A-Fa-f]+)>/g)) {
      const hex = m[1];
      if (!hex || hex.length % 2 !== 0) continue;
      parts.push(Buffer.from(hex, 'hex').toString('latin1'));
    }
    const text = parts.join('');
    // PDF concatena linhas sem separador — usa lookahead negativo em dígito.
    expect(text).toContain('pCbsSn: 0.015');
    expect(text).toContain('pIbsSn: 0.001');
    expect(text).toContain('tCbsRegular: 0.088');
    expect(text).toContain('tIbsRegular: 0.001');
    expect(text).toContain('aliquotaEfetivaDas: 0.073');
    expect(text).toContain('resultadoBrl: 100.50');
    // Não arredondou para 2 casas (0.01 / 0.00 / 0.09 / 0.07)
    expect(text).not.toMatch(/pCbsSn:\s*0\.01(?![0-9])/);
    expect(text).not.toMatch(/pIbsSn:\s*0\.00(?![0-9])/);
    expect(text).not.toMatch(/tCbsRegular:\s*0\.09(?![0-9])/);
    expect(text).not.toMatch(/aliquotaEfetivaDas:\s*0\.07(?![0-9])/);
    void CRC_DISCLAIMER;
  });
});
