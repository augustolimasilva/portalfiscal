import { afterEach, describe, expect, it, vi } from 'vitest';

import AdmZip from 'adm-zip';

import {
  FocusNfeCaptureAdapter,
  NuvemFiscalCaptureAdapter,
  QiveCaptureAdapter,
  SiegCaptureAdapter,
  extractXmlFromSiegZip,
  parseSiegDownloadBody,
} from './http-capture.adapters';

const SAMPLE_XML =
  '<?xml version="1.0"?><nfeProc><chNFe>35251212345678000199550010000000011123456789</chNFe></nfeProc>';

describe('HTTP capture adapters (mocked fetch)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('SIEG lista por NSU e baixa XMLs', async () => {
    const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/consultar-nsu')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith('/api/v1/buscar-xmls/nsu')) {
        expect(init?.method).toBe('POST');
        return new Response(
          JSON.stringify({
            Data: {
              ListaNsuConsulta: [
                { NumeroNsu: 11, TipoXml: 'Nfe', ChaveAcesso: '35251212345678000199550010000000011123456789' },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/v1/baixar-xml/nsu')) {
        return new Response(
          JSON.stringify({ Data: { Xml: SAMPLE_XML } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const adapter = new SiegCaptureAdapter({
      fetchImpl: fetchImpl as typeof fetch,
      baseUrl: 'https://api.sieg.test',
    });

    const test = await adapter.testConnection({
      jwt: 'jwt-token',
      apiKey: 'api-key',
    });
    expect(test.ok).toBe(true);

    const result = await adapter.fetchSinceCursor({
      cnpj: '12345678000199',
      credentials: { jwt: 'jwt-token', apiKey: 'api-key' },
      lastNsu: '10',
      limit: 10,
    });
    expect(result.documents).toHaveLength(1);
    expect(result.nextNsu).toBe('11');
    expect(result.documents[0]?.xmlUtf8).toContain('chNFe');
  });

  it('SIEG extrai XML de resposta ZIP (documentação .ZIP)', async () => {
    const zip = new AdmZip();
    zip.addFile('nota.xml', Buffer.from(SAMPLE_XML, 'utf8'));
    const zipBytes = zip.toBuffer();

    const fetchImpl = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/buscar-xmls/nsu')) {
        return new Response(
          JSON.stringify({
            Data: {
              ListaNsuConsulta: [
                {
                  NumeroNsu: 20,
                  TipoXml: 'Nfe',
                  ChaveAcesso:
                    '35251212345678000199550010000000011123456789',
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/baixar-xml/nsu')) {
        return new Response(zipBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/zip' },
        });
      }
      return new Response('nf', { status: 404 });
    });

    const adapter = new SiegCaptureAdapter({
      fetchImpl: fetchImpl as typeof fetch,
      baseUrl: 'https://api.sieg.test',
    });
    const result = await adapter.fetchSinceCursor({
      cnpj: '12345678000199',
      credentials: { jwt: 'jwt', apiKey: 'key' },
      lastNsu: '19',
      limit: 5,
    });
    expect(result.documents).toHaveLength(1);
    expect(result.documents[0]?.xmlUtf8).toContain('chNFe');
  });

  it('extractXmlFromSiegZip lê ZIP de exemplo', async () => {
    const zip = new AdmZip();
    zip.addFile('doc.xml', Buffer.from(SAMPLE_XML, 'utf8'));
    const xml = extractXmlFromSiegZip(zip.toBuffer());
    expect(xml).toContain('chNFe');

    const asResponse = new Response(zip.toBuffer(), {
      status: 200,
      headers: { 'Content-Type': 'application/zip' },
    });
    const parsed = await parseSiegDownloadBody(asResponse);
    expect(parsed).toContain('chNFe');
  });

  it('Qive pagina com Paginator e decodifica XML base64', async () => {
    const xmlB64 = Buffer.from(SAMPLE_XML, 'utf8').toString('base64');
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          data: [{ AccessKey: '35251212345678000199550010000000011123456789', Xml: xmlB64 }],
          Paginator: 'cursor-next',
        }),
        { status: 200 },
      );
    });

    const adapter = new QiveCaptureAdapter({
      fetchImpl: fetchImpl as typeof fetch,
      baseUrl: 'https://api.qive.test',
    });

    const result = await adapter.fetchSinceCursor({
      cnpj: '12345678000199',
      credentials: { apiId: 'id', apiKey: 'key' },
      lastNsu: 'cursor-prev',
      limit: 10,
    });
    expect(result.documents).toHaveLength(1);
    expect(result.nextNsu).toBe('cursor-next');
    expect(result.hasMore).toBe(true);
    const firstCall = fetchImpl.mock.calls[0] as unknown as [
      string | URL,
      RequestInit?,
    ];
    const body = JSON.parse(String(firstCall[1]?.body));
    expect(body.Paginator).toBe('cursor-prev');
  });

  it('Focus NFe usa versao como cursor e Basic Auth', async () => {
    const auths: string[] = [];
    const fetchImpl = vi.fn(
      async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        if (headers.Authorization) auths.push(headers.Authorization);
        if (url.includes('/v2/nfes_recebidas') && !url.includes('.xml')) {
          return new Response(
            JSON.stringify([
              {
                chave_nfe: '35251212345678000199550010000000011123456789',
                data_emissao: '2026-12-01T10:00:00-03:00',
                versao: 42,
              },
            ]),
            {
              status: 200,
              headers: { 'X-Max-Version': '42' },
            },
          );
        }
        if (url.endsWith('.xml')) {
          return new Response(SAMPLE_XML, {
            status: 200,
            headers: { 'Content-Type': 'application/xml' },
          });
        }
        return new Response('nf', { status: 404 });
      },
    );

    const adapter = new FocusNfeCaptureAdapter({
      fetchImpl: fetchImpl as typeof fetch,
      baseUrl: 'https://api.focus.test',
    });

    const result = await adapter.fetchSinceCursor({
      cnpj: '12345678000199',
      credentials: { token: 'focus-token' },
      lastNsu: '40',
      limit: 10,
    });
    expect(result.documents).toHaveLength(1);
    expect(result.nextNsu).toBe('42');
    expect(auths[0]?.startsWith('Basic ')).toBe(true);
  });

  it('Nuvem Fiscal autentica OAuth e distribui por dist-nsu', async () => {
    const fetchImpl = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/oauth/token')) {
        return new Response(
          JSON.stringify({ access_token: 'nv-token' }),
          { status: 200 },
        );
      }
      if (url.endsWith('/distribuicao/nfe') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'dist-1',
            status: 'concluido',
            ultimo_nsu: 15,
            max_nsu: 20,
            documentos: [
              {
                id: 'doc-1',
                nsu: 15,
                chave_acesso: '35251212345678000199550010000000011123456789',
                tipo_documento: 'nota',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/documentos/doc-1/xml')) {
        return new Response(SAMPLE_XML, { status: 200 });
      }
      return new Response('nf', { status: 404 });
    });

    const adapter = new NuvemFiscalCaptureAdapter({
      fetchImpl: fetchImpl as typeof fetch,
      baseUrl: 'https://api.nuvem.test',
    });

    const result = await adapter.fetchSinceCursor({
      cnpj: '12345678000199',
      credentials: { clientId: 'cid', clientSecret: 'sec' },
      lastNsu: '10',
      limit: 5,
    });
    expect(result.documents).toHaveLength(1);
    expect(result.nextNsu).toBe('15');
    expect(result.hasMore).toBe(true);
  });
});
