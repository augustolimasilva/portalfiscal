import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import PDFDocument from 'pdfkit';

export type WhiteLabelPdfInput = {
  title: string;
  tenantName: string;
  logoUrl: string | null;
  primaryColorHex: string;
  fiscalRuleVersionId: string;
  competence: string;
  kpis: Array<{ label: string; value: string }>;
  /** Linhas de corpo (números já salvos — não recalcular). */
  bodyLines: string[];
  /** Aviso específico (ex.: retorno incremental da Apuração). */
  notices?: string[];
  aiSummaryText?: string | null;
  footerExtra?: string[];
};

/**
 * Gera PDF white-label determinístico (sem recalcular tributos).
 * Rodapé de todas as páginas: fiscal_rule_version_id + CRC_DISCLAIMER literal.
 */
export async function renderWhiteLabelPdf(
  input: WhiteLabelPdfInput,
): Promise<Buffer> {
  const primary = normalizeHex(input.primaryColorHex) ?? '#0F766E';

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      bufferPages: true,
      margins: { top: 48, bottom: 80, left: 48, right: 48 },
      info: {
        Title: input.title,
        Author: input.tenantName,
        Subject: `fiscal_rule_version_id=${input.fiscalRuleVersionId}`,
        Keywords: CRC_DISCLAIMER,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      // Comentários PDF com literais UTF-8 (além do rodapé renderizado).
      const comment = Buffer.from(
        `\n% CRC_DISCLAIMER: ${CRC_DISCLAIMER}\n% LOGO_URL: ${input.logoUrl ?? ''}\n% PRIMARY_COLOR: ${primary}\n`,
        'utf8',
      );
      resolve(Buffer.concat([...chunks, comment]));
    });
    doc.on('error', reject);

    // Cabeçalho white-label
    doc.rect(0, 0, doc.page.width, 8).fill(primary);
    doc.moveDown(0.5);
    doc.fontSize(16).fillColor(primary).text(input.tenantName);
    if (input.logoUrl) {
      doc.fontSize(8).fillColor('#64748b').text(`Logo: ${input.logoUrl}`);
    }
    doc.moveDown(0.3);
    doc.fontSize(14).fillColor('#0f172a').text(input.title);
    doc
      .fontSize(10)
      .fillColor('#475569')
      .text(`Competência: ${input.competence}`);
    doc.moveDown(0.6);

    if (input.kpis.length > 0) {
      doc.fontSize(11).fillColor('#0f172a').text('Indicadores');
      for (const kpi of input.kpis) {
        doc.fontSize(10).fillColor('#1e293b').text(`${kpi.label}: ${kpi.value}`);
      }
      doc.moveDown(0.5);
    }

    if (input.aiSummaryText) {
      doc.fontSize(11).fillColor('#0f172a').text('Resumo executivo');
      doc.fontSize(9).fillColor('#334155').text(input.aiSummaryText, {
        align: 'justify',
      });
      doc.moveDown(0.5);
    }

    for (const notice of input.notices ?? []) {
      doc.fontSize(9).fillColor('#b45309').text(notice);
    }
    if ((input.notices?.length ?? 0) > 0) doc.moveDown(0.4);

    for (const line of input.bodyLines) {
      doc.fontSize(9).fillColor('#1e293b').text(line);
    }

    for (const extra of input.footerExtra ?? []) {
      doc.moveDown(0.3);
      doc.fontSize(8).fillColor('#64748b').text(extra);
    }

    // Rodapé em todas as páginas (sem disparar novas páginas)
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      const bottom = doc.page.height - 56;
      doc
        .fontSize(7)
        .fillColor('#334155')
        .text(
          `fiscal_rule_version_id: ${input.fiscalRuleVersionId}`,
          48,
          bottom,
          {
            width: doc.page.width - 96,
            lineBreak: false,
          },
        );
      doc
        .fontSize(6.5)
        .fillColor('#475569')
        .text(CRC_DISCLAIMER, 48, bottom + 12, {
          width: doc.page.width - 96,
          height: 40,
          lineBreak: true,
        });
    }

    doc.end();
  });
}

function normalizeHex(hex: string | null | undefined): string | null {
  if (!hex) return null;
  const cleaned = hex.trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(cleaned)) return cleaned;
  if (/^[0-9A-Fa-f]{6}$/.test(cleaned)) return `#${cleaned}`;
  return null;
}
