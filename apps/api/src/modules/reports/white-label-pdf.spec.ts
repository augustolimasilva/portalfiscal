import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import { describe, expect, it } from 'vitest';

import {
  TINY_PNG,
  countPdfPages,
  renderWhiteLabelPdfDetailed,
} from './white-label-pdf';

describe('renderWhiteLabelPdf', () => {
  it('gera 1 página no PDF Executivo, embute logo e rodapé único por página', async () => {
    const ruleId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const result = await renderWhiteLabelPdfDetailed({
      title: 'PDF Executivo — Apuração Assistida CBS',
      tenantName: 'Escritório Demo',
      logoUrl: null,
      logoImage: TINY_PNG,
      primaryColorHex: '#0F766E',
      fiscalRuleVersionId: ruleId,
      competence: '2026-12',
      kpis: [
        { label: 'Conciliadas', value: '1' },
        { label: 'Risco', value: '15.00' },
      ],
      bodyLines: ['Conciliadas: 1', 'Risco total (R$): 15.00'],
      notices: [
        'Aviso: o retorno oficial da Apuração Assistida CBS é incremental.',
      ],
      singlePage: true,
    });

    expect(result.buffer.subarray(0, 4).toString('utf8')).toBe('%PDF');
    expect(result.pageCount).toBe(1);
    expect(countPdfPages(result.buffer)).toBe(1);

    const extracted = extractPdfText(result.buffer);
    expect(extracted).not.toContain('fiscal_rule_version_id');
    expect(extracted).not.toContain(ruleId);
    expect(extracted).not.toContain('sourceKind');
    expect(countDisclaimerOccurrences(result.buffer)).toBe(1);
    // Logo embutido como imagem (não texto "Logo: <url>")
    expect(extracted).not.toContain('Logo:');
    expect(extracted).not.toContain('LOGO_URL:');
    // Logo embutido como XObject de imagem (não URL em texto).
    expect(result.buffer.toString('latin1')).toContain('/Subtype /Image');
  });

  it('CA-47.26 — logo bloqueado pelo SSRF: PDF sem logo, com CRC e sem version id', async () => {
    const ruleId = 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const result = await renderWhiteLabelPdfDetailed({
      title: 'Relatório sem logo',
      tenantName: 'Escritório Demo',
      // Forma IPv6 mapped expandida bloqueada pelo filtro #47.
      logoUrl: 'https://[0:0:0:0:0:ffff:7f00:1]/evil.png',
      primaryColorHex: '#0F766E',
      fiscalRuleVersionId: ruleId,
      competence: '2026-12',
      kpis: [{ label: 'Itens', value: '1' }],
      bodyLines: ['conteudo salvo'],
      singlePage: true,
    });

    expect(result.buffer.subarray(0, 4).toString('utf8')).toBe('%PDF');
    const extracted = extractPdfText(result.buffer);
    expect(extracted).not.toContain('fiscal_rule_version_id');
    expect(extracted).not.toContain(ruleId);
    expect(countDisclaimerOccurrences(result.buffer)).toBeGreaterThanOrEqual(1);
    // Sem logo embutido (fetch SSRF devolveu null).
    expect(result.buffer.toString('latin1')).not.toContain('/Subtype /Image');
  });

  it('repete o CRC uma única vez em cada página quando há múltiplas páginas', async () => {
    const ruleId = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const longLines = Array.from({ length: 80 }, (_, i) =>
      `Linha de conteúdo ${i + 1}: valores salvos Preço base=10.00 CBS=1.00 IBS=0.10`,
    );
    const result = await renderWhiteLabelPdfDetailed({
      title: 'Relatório longo',
      tenantName: 'Escritório Demo',
      logoUrl: null,
      primaryColorHex: '#0F766E',
      fiscalRuleVersionId: ruleId,
      competence: '2026-12',
      kpis: [],
      bodyLines: longLines,
      singlePage: false,
    });

    expect(result.pageCount).toBeGreaterThan(1);
    expect(countPdfPages(result.buffer)).toBe(result.pageCount);
    expect(countDisclaimerOccurrences(result.buffer)).toBe(result.pageCount);
    const extracted = extractPdfText(result.buffer);
    expect(extracted).not.toContain('fiscal_rule_version_id');
    expect(extracted.split(ruleId).length - 1).toBe(0);
  });
});

/** PDFKit emite texto como hex em operadores TJ; reconstrói para asserts. */
function extractPdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const parts: string[] = [];
  for (const m of raw.matchAll(/<([0-9A-Fa-f]+)>/g)) {
    const hex = m[1];
    if (!hex || hex.length % 2 !== 0) continue;
    parts.push(Buffer.from(hex, 'hex').toString('latin1'));
  }
  return parts.join('');
}

function countDisclaimerOccurrences(pdf: Buffer): number {
  const text = extractPdfText(pdf);
  // Marcadores ASCII do CRC_DISCLAIMER (acentos podem fragmentar o hex).
  const marker = 'Ferramenta auxiliar de apoio';
  const hitsMarker = text.split(marker).length - 1;
  const hitsFull = text.split(CRC_DISCLAIMER).length - 1;
  return Math.max(hitsMarker, hitsFull);
}
