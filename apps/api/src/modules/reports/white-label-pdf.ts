import { CRC_DISCLAIMER } from '@saas-fiscal/shared';
import PDFDocument from 'pdfkit';

export type WhiteLabelPdfInput = {
  title: string;
  tenantName: string;
  logoUrl: string | null;
  /** Bytes da imagem do logo (PNG/JPEG); quando ausente, tenta baixar `logoUrl`. */
  logoImage?: Buffer | null;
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
  /** Força conteúdo em uma página (PDF Executivo da Apuração). */
  singlePage?: boolean;
};

export type WhiteLabelPdfResult = {
  buffer: Buffer;
  pageCount: number;
};

/** Espaço reservado no rodapé (dentro da página; não abaixo da margem). */
const FOOTER_BAND = 52;
const PAGE_BOTTOM_MARGIN = FOOTER_BAND + 12;

/**
 * Gera PDF white-label determinístico (sem recalcular tributos).
 * Rodapé de todas as páginas: fiscal_rule_version_id + CRC_DISCLAIMER literal (uma vez).
 */
export async function renderWhiteLabelPdf(
  input: WhiteLabelPdfInput,
): Promise<Buffer> {
  const result = await renderWhiteLabelPdfDetailed(input);
  return result.buffer;
}

export async function renderWhiteLabelPdfDetailed(
  input: WhiteLabelPdfInput,
): Promise<WhiteLabelPdfResult> {
  const primary = normalizeHex(input.primaryColorHex) ?? '#0F766E';
  const logoImage =
    input.logoImage ?? (await tryFetchLogo(input.logoUrl));

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      bufferPages: true,
      autoFirstPage: true,
      // Sem compressão: disclaimer CRC e version id ficam legíveis no PDF (QA/auditoria).
      compress: false,
      margins: {
        top: 48,
        bottom: PAGE_BOTTOM_MARGIN,
        left: 48,
        right: 48,
      },
      info: {
        Title: input.title,
        Author: input.tenantName,
        Subject: `fiscal_rule_version_id=${input.fiscalRuleVersionId}`,
      },
    });
    const chunks: Buffer[] = [];
    let pageCount = 0;
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      const buffer = Buffer.concat(chunks);
      resolve({
        buffer,
        pageCount: pageCount > 0 ? pageCount : countPdfPages(buffer),
      });
    });
    doc.on('error', reject);

    // Cabeçalho white-label
    doc.rect(0, 0, doc.page.width, 8).fill(primary);
    doc.moveDown(0.5);

    if (logoImage) {
      try {
        doc.image(logoImage, 48, doc.y, { height: 36, fit: [120, 36] });
        doc.moveDown(3);
      } catch {
        // Imagem inválida: segue só com o nome do escritório.
      }
    }

    doc.fontSize(16).fillColor(primary).text(input.tenantName);
    doc.moveDown(0.3);
    doc.fontSize(14).fillColor('#0f172a').text(input.title);
    doc
      .fontSize(10)
      .fillColor('#475569')
      .text(`Competência: ${input.competence}`);
    doc.moveDown(0.5);

    if (input.kpis.length > 0) {
      doc.fontSize(11).fillColor('#0f172a').text('Indicadores');
      for (const kpi of input.kpis) {
        doc.fontSize(10).fillColor('#1e293b').text(`${kpi.label}: ${kpi.value}`);
      }
      doc.moveDown(0.4);
    }

    if (input.aiSummaryText) {
      doc.fontSize(11).fillColor('#0f172a').text('Resumo executivo');
      doc.fontSize(9).fillColor('#334155').text(input.aiSummaryText, {
        align: 'justify',
        height: input.singlePage ? 72 : undefined,
        ellipsis: Boolean(input.singlePage),
      });
      doc.moveDown(0.4);
    }

    for (const notice of input.notices ?? []) {
      doc.fontSize(9).fillColor('#b45309').text(notice, {
        height: input.singlePage ? 28 : undefined,
        ellipsis: true,
      });
    }
    if ((input.notices?.length ?? 0) > 0) doc.moveDown(0.3);

    const contentBottom = doc.page.height - PAGE_BOTTOM_MARGIN - 4;
    for (const line of input.bodyLines) {
      if (input.singlePage && doc.y >= contentBottom - 10) {
        break;
      }
      const remaining = Math.max(10, contentBottom - doc.y);
      doc.fontSize(9).fillColor('#1e293b').text(line, {
        height: input.singlePage ? remaining : undefined,
        ellipsis: Boolean(input.singlePage),
      });
    }

    for (const extra of input.footerExtra ?? []) {
      if (input.singlePage && doc.y >= contentBottom - 10) break;
      doc.moveDown(0.2);
      doc.fontSize(8).fillColor('#64748b').text(extra, {
        height: input.singlePage ? 20 : undefined,
        ellipsis: true,
      });
    }

    // Rodapé na banda reservada (bufferPages + switchToPage).
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      paintFooter(doc, input.fiscalRuleVersionId);
    }

    const after = doc.bufferedPageRange();
    pageCount = after.count;
    if (input.singlePage && pageCount !== 1) {
      reject(
        new Error(
          `PDF Executivo deveria ter 1 página; obtido ${pageCount}`,
        ),
      );
      return;
    }

    doc.end();
  });
}

function paintFooter(
  doc: InstanceType<typeof PDFDocument>,
  fiscalRuleVersionId: string,
): void {
  const pageHeight = doc.page.height;
  const pageWidth = doc.page.width;
  const bandTop = pageHeight - FOOTER_BAND;

  // PDFKit: y > maxY (height - margins.bottom) cria nova página.
  doc.page.margins.bottom = 0;

  doc
    .strokeColor('#cbd5e1')
    .lineWidth(0.5)
    .moveTo(48, bandTop)
    .lineTo(pageWidth - 48, bandTop)
    .stroke();

  doc.font('Helvetica');
  doc.fillColor('#334155').fontSize(7);
  doc.text(`fiscal_rule_version_id: ${fiscalRuleVersionId}`, 48, bandTop + 4, {
    width: pageWidth - 96,
    lineBreak: false,
  });

  // Disclaimer CRC literal (WinAnsi: acentos viram escapes octais no stream).
  doc.fillColor('#475569').fontSize(6);
  doc.text(CRC_DISCLAIMER, 48, bandTop + 16, {
    width: pageWidth - 96,
    height: FOOTER_BAND - 20,
    align: 'left',
  });
}

/**
 * Conta páginas via objetos `/Type /Page` com `/Parent` (ignora `/Pages` e falso-positivo em streams).
 */
export function countPdfPages(pdf: Buffer): number {
  const text = pdf.toString('latin1');
  const matches = text.match(/\/Type\s*\/Page\s*\/Parent\b/g);
  return matches?.length ?? 0;
}

async function tryFetchLogo(logoUrl: string | null): Promise<Buffer | null> {
  if (!logoUrl) return null;
  if (logoUrl.startsWith('data:image/')) {
    const base64 = logoUrl.split(',')[1];
    if (!base64) return null;
    return Buffer.from(base64, 'base64');
  }
  if (!/^https?:\/\//i.test(logoUrl)) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_000);
    const res = await fetch(logoUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > 2_000_000) return null;
    return bytes;
  } catch {
    return null;
  }
}

function normalizeHex(hex: string | null | undefined): string | null {
  if (!hex) return null;
  const cleaned = hex.trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(cleaned)) return cleaned;
  if (/^[0-9A-Fa-f]{6}$/.test(cleaned)) return `#${cleaned}`;
  return null;
}

/** PNG 1x1 transparente mínimo para testes. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
