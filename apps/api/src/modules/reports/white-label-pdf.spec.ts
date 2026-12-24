import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { describe, expect, it } from 'vitest';

import { renderWhiteLabelPdf } from './white-label-pdf';

describe('renderWhiteLabelPdf', () => {
  it('inclui logo/cor, fiscal_rule_version_id e CRC_DISCLAIMER literal', async () => {
    const ruleId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const pdf = await renderWhiteLabelPdf({
      title: 'PDF Executivo — Apuração',
      tenantName: 'Escritório Demo',
      logoUrl: 'https://cdn.example/logo.png',
      primaryColorHex: '#0F766E',
      fiscalRuleVersionId: ruleId,
      competence: '2026-12',
      kpis: [
        { label: 'Conciliadas', value: '1' },
        { label: 'Risco', value: '15.00' },
      ],
      bodyLines: ['P_base=88.72 CBS=6.40 IBS=0.07 P_final=95.19'],
      notices: [
        'Aviso: o retorno oficial da Apuração Assistida CBS é incremental.',
      ],
    });

    expect(pdf.subarray(0, 4).toString('utf8')).toBe('%PDF');
    const asUtf8 = pdf.toString('utf8');
    expect(asUtf8).toContain(ruleId);
    expect(asUtf8).toContain(CRC_DISCLAIMER);
    expect(asUtf8).toContain('LOGO_URL: https://cdn.example/logo.png');
    expect(asUtf8).toContain('PRIMARY_COLOR: #0F766E');
  });
});
