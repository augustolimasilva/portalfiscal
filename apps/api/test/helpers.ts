import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import request from 'supertest';

export function parseCookies(res: Response): Record<string, string> {
  const header = res.headers['set-cookie'];
  const lines = Array.isArray(header) ? header : header ? [header] : [];
  const cookies: Record<string, string> = {};
  for (const line of lines) {
    const pair = line.split(';')[0];
    if (!pair) continue;
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    cookies[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return cookies;
}

export function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}

export function mergeCookies(
  current: Record<string, string>,
  res: Response,
): Record<string, string> {
  return { ...current, ...parseCookies(res) };
}

/** XML mínimo aceito pelo motor mock / parser de teste. */
export function buildMinimalXml(accessKey44: string, crt = 3): string {
  return `
<nfeSimulado>
  <accessKey44>${accessKey44}</accessKey44>
  <crt>${crt}</crt>
  <issuerCnpj>11222333000181</issuerCnpj>
  <totalAmountBrl>1000.00</totalAmountBrl>
  <declaredCbsBrl>9.00</declaredCbsBrl>
  <declaredIbsBrl>1.00</declaredIbsBrl>
  <item>
    <itemNumber>1</itemNumber>
    <xProd>Produto Teste</xProd>
    <ncm>22030000</ncm>
    <cfop>5102</cfop>
    <quantity>1</quantity>
    <unitValueBrl>1000.00</unitValueBrl>
    <totalValueBrl>1000.00</totalValueBrl>
    <cst>000</cst>
    <cClassTrib>000001</cClassTrib>
    <declaredCbsBrl>9.00</declaredCbsBrl>
    <declaredIbsBrl>1.00</declaredIbsBrl>
    <hasIbscbsGroup>true</hasIbscbsGroup>
  </item>
</nfeSimulado>`;
}

export async function waitForBatchStatus(
  app: INestApplication,
  cookies: Record<string, string>,
  batchId: string,
  timeoutMs = 60_000,
): Promise<{
  id: string;
  status: string;
  processedFiles: number;
  totalFiles: number;
  failedFiles: number;
}> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await request(app.getHttpServer())
      .get(`/api/batches/${batchId}`)
      .set('Cookie', cookieHeader(cookies));
    if (
      res.status === 200 &&
      ['COMPLETED', 'PARTIAL_ERROR', 'FAILED'].includes(res.body.status)
    ) {
      return res.body as {
        id: string;
        status: string;
        processedFiles: number;
        totalFiles: number;
        failedFiles: number;
      };
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timeout aguardando lote ${batchId}`);
}
