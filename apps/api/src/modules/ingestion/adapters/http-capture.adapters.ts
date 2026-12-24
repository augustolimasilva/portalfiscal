import AdmZip from 'adm-zip';

import type {
  CapturedDocument,
  CaptureDocType,
  CaptureProvider,
  FetchSinceCursorResult,
  XmlCaptureAdapter,
} from './xml-capture.adapter';

/** Limites de ZIP SIEG (proteção zip bomb). */
export const SIEG_ZIP_MAX_ENTRIES = 50;
export const SIEG_ZIP_MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MiB
export const SIEG_ZIP_MAX_SINGLE_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB

export type HttpFetch = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

type AdapterHttpDeps = {
  fetchImpl?: HttpFetch;
  baseUrl?: string;
};

function resolveFetch(deps?: AdapterHttpDeps): HttpFetch {
  return deps?.fetchImpl ?? fetch;
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

function envBase(name: string, fallback: string): string {
  const fromEnv = process.env[name]?.trim();
  return (fromEnv && fromEnv.length > 0 ? fromEnv : fallback).replace(/\/$/, '');
}

function requireCred(
  credentials: Record<string, string>,
  keys: string[],
  label: string,
): string {
  for (const key of keys) {
    const value = credentials[key]?.trim();
    if (value) return value;
  }
  throw new Error(`${label}: credencial ausente (${keys.join('|')})`);
}

function mapDocType(raw: string | undefined | null): CaptureDocType {
  const n = (raw ?? '').toLowerCase();
  if (n.includes('nfce') || n.includes('nfc-e') || n === '2' || n === '65') {
    return 'NFCE';
  }
  if (n.includes('nfse') || n.includes('nfs-e') || n === '3') {
    return 'NFSE';
  }
  return 'NFE';
}

function extractAccessKey(xml: string, fallback?: string): string {
  const match =
    xml.match(/<chNFe>(\d{44})<\/chNFe>/i) ??
    xml.match(/Id="NFe(\d{44})"/i) ??
    xml.match(/(\d{44})/);
  const key = match?.[1] ?? fallback ?? '';
  return key.slice(0, 44);
}

/**
 * SIEG — docs públicas:
 * https://integracoes.sieg.com/clientes-sieg/docs/buscar-xmls-nsu
 * https://integracoes.sieg.com/clientes-sieg/docs/baixar-xml-nsu
 * Auth: Authorization Bearer JWT + X-API-Key
 */
export class SiegCaptureAdapter implements XmlCaptureAdapter {
  readonly provider = 'SIEG' as const;

  constructor(private readonly deps: AdapterHttpDeps = {}) {}

  private baseUrl(): string {
    return (
      this.deps.baseUrl ??
      envBase('SIEG_API_BASE_URL', 'https://api.sieg.com')
    );
  }

  private authHeaders(credentials: Record<string, string>): Record<string, string> {
    const jwt = requireCred(
      credentials,
      ['jwt', 'jwtToken', 'bearerToken', 'accessToken'],
      'SIEG',
    );
    const apiKey = requireCred(
      credentials,
      ['apiKey', 'xApiKey', 'token'],
      'SIEG',
    );
    return {
      Authorization: `Bearer ${jwt}`,
      'X-API-Key': apiKey,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
  }

  async testConnection(
    decryptedCredentials: Record<string, string>,
  ): Promise<{ ok: boolean; message?: string }> {
    try {
      const http = resolveFetch(this.deps);
      const res = await http(`${this.baseUrl()}/api/v1/consultar-nsu`, {
        method: 'GET',
        headers: this.authHeaders(decryptedCredentials),
      });
      if (!res.ok) {
        return { ok: false, message: `SIEG HTTP ${res.status}` };
      }
      return { ok: true, message: 'SIEG OK' };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'SIEG falhou',
      };
    }
  }

  async fetchSinceCursor(input: {
    cnpj: string;
    credentials: Record<string, string>;
    lastNsu: string | null;
    limit: number;
  }): Promise<FetchSinceCursorResult> {
    const http = resolveFetch(this.deps);
    const nsuInicial = Math.max(1, Number(input.lastNsu ?? '0') + 1);
    const limite = Math.min(50, Math.max(1, input.limit));
    const listRes = await http(`${this.baseUrl()}/api/v1/buscar-xmls/nsu`, {
      method: 'POST',
      headers: this.authHeaders(input.credentials),
      body: JSON.stringify({
        NsuInicial: nsuInicial,
        LimiteResultados: limite,
      }),
    });
    if (!listRes.ok) {
      throw new Error(`SIEG buscar-xmls/nsu HTTP ${listRes.status}`);
    }
    const listJson = (await listRes.json()) as {
      Data?: {
        ListaNsuConsulta?: Array<{
          NumeroNsu?: number;
          TipoXml?: string;
          ChaveAcesso?: string;
        }>;
      };
      ListaNsuConsulta?: Array<{
        NumeroNsu?: number;
        TipoXml?: string;
        ChaveAcesso?: string;
      }>;
    };
    const items =
      listJson.Data?.ListaNsuConsulta ?? listJson.ListaNsuConsulta ?? [];
    if (items.length === 0) {
      return { documents: [], nextNsu: input.lastNsu, hasMore: false };
    }

    const documents: CapturedDocument[] = [];
    let maxNsu = Number(input.lastNsu ?? '0');
    for (const item of items) {
      const nsu = Number(item.NumeroNsu ?? 0);
      if (nsu > maxNsu) maxNsu = nsu;
      const download = await http(`${this.baseUrl()}/api/v1/baixar-xml/nsu`, {
        method: 'POST',
        headers: this.authHeaders(input.credentials),
        body: JSON.stringify({ Nsu: nsu }),
      });
      if (!download.ok) {
        throw new Error(`SIEG baixar-xml/nsu HTTP ${download.status}`);
      }
      const xmlUtf8 = await parseSiegDownloadBody(download);
      if (!xmlUtf8) continue;
      documents.push({
        accessKey44: extractAccessKey(xmlUtf8, item.ChaveAcesso),
        docType: mapDocType(item.TipoXml),
        xmlUtf8,
        issuedAt: new Date().toISOString(),
      });
    }

    return {
      documents,
      nextNsu: String(maxNsu),
      hasMore: items.length >= limite,
    };
  }
}

/**
 * Parse da resposta SIEG `baixar-xml/nsu`:
 * - application/zip (ou assinatura PK) → extrai XML do ZIP
 * - application/json → campos Xml/base64
 * - application/xml / text → XML direto
 */
export async function parseSiegDownloadBody(
  response: Response,
): Promise<string | null> {
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.byteLength === 0) return null;

  const looksZip =
    contentType.includes('zip') ||
    contentType.includes('octet-stream') ||
    isZipMagic(bytes);

  if (looksZip && isZipMagic(bytes)) {
    return extractXmlFromSiegZip(bytes);
  }

  if (
    contentType.includes('json') ||
    bytes.toString('utf8', 0, 1) === '{' ||
    bytes.toString('utf8', 0, 1) === '['
  ) {
    try {
      const payload = JSON.parse(bytes.toString('utf8')) as unknown;
      return extractSiegXmlFromJson(payload);
    } catch {
      // cai para XML/texto
    }
  }

  const asText = bytes.toString('utf8');
  if (asText.includes('<')) return asText;
  return null;
}

export function isZipMagic(bytes: Buffer): boolean {
  // PK\x03\x04 (local file) ou PK\x05\x06 (empty) ou PK\x07\x08
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  );
}

/**
 * Extrai o primeiro XML de um ZIP SIEG com limites anti zip-bomb.
 * Exportado para testes.
 */
export function extractXmlFromSiegZip(zipBytes: Buffer): string | null {
  if (!isZipMagic(zipBytes)) return null;
  if (zipBytes.byteLength > SIEG_ZIP_MAX_UNCOMPRESSED_BYTES) {
    throw new Error('SIEG ZIP excede tamanho máximo');
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBytes);
  } catch {
    throw new Error('SIEG ZIP inválido');
  }

  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  if (entries.length > SIEG_ZIP_MAX_ENTRIES) {
    throw new Error('SIEG ZIP com demasiadas entradas');
  }

  let totalUncompressed = 0;
  for (const entry of entries) {
    const headerSize = entry.header?.size ?? 0;
    totalUncompressed += headerSize;
    if (headerSize > SIEG_ZIP_MAX_SINGLE_FILE_BYTES) {
      throw new Error('SIEG ZIP: arquivo individual excede limite');
    }
    if (totalUncompressed > SIEG_ZIP_MAX_UNCOMPRESSED_BYTES) {
      throw new Error('SIEG ZIP: descompressão excede limite');
    }
  }

  for (const entry of entries) {
    const name = entry.entryName.replace(/\\/g, '/');
    if (name.includes('..') || name.startsWith('/')) continue;
    let data: Buffer;
    try {
      data = entry.getData();
    } catch {
      throw new Error('SIEG ZIP: falha ao descompactar entrada');
    }
    if (data.byteLength > SIEG_ZIP_MAX_SINGLE_FILE_BYTES) {
      throw new Error('SIEG ZIP: arquivo descompactado excede limite');
    }
    const text = data.toString('utf8');
    if (text.includes('<') && (name.toLowerCase().endsWith('.xml') || text.includes('<?xml') || text.includes('<nfe') || text.includes('<NFe'))) {
      return text;
    }
  }

  // Fallback: qualquer entrada com conteúdo XML (mesma barreira de path traversal)
  for (const entry of entries) {
    const name = entry.entryName.replace(/\\/g, '/');
    if (name.includes('..') || name.startsWith('/')) continue;
    try {
      const text = entry.getData().toString('utf8');
      if (text.includes('<')) return text;
    } catch {
      // ignore
    }
  }
  return null;
}

function extractSiegXmlFromJson(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const root = payload as Record<string, unknown>;
  const data = (root.Data ?? root) as Record<string, unknown>;
  const candidates = [
    data.Xml,
    data.xml,
    data.XmlContent,
    data.ConteudoXml,
    Array.isArray(data.Xmls) ? data.Xmls[0] : undefined,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.includes('<')) return c;
    if (typeof c === 'string' && c.length > 0) {
      try {
        const decoded = Buffer.from(c, 'base64').toString('utf8');
        if (decoded.includes('<')) return decoded;
      } catch {
        // ignore
      }
    }
  }
  return null;
}

/**
 * Qive (Arquivei) — docs públicas:
 * https://ajuda.qive.com.br/pt-BR/articles/18777786-api-saas-notas-fiscais-eletronicas-nf-e
 * https://developers.qive.com.br/
 * Auth: X-API-ID + X-API-KEY + X-Use-ApiGateway: always
 * Cursor incremental: campo `Paginator` (não NSU SEFAZ).
 */
export class QiveCaptureAdapter implements XmlCaptureAdapter {
  readonly provider = 'QIVE' as const;

  constructor(private readonly deps: AdapterHttpDeps = {}) {}

  private baseUrl(): string {
    return (
      this.deps.baseUrl ??
      envBase('QIVE_API_BASE_URL', 'https://api.arquivei.com.br')
    );
  }

  private authHeaders(credentials: Record<string, string>): Record<string, string> {
    const apiId = requireCred(credentials, ['apiId', 'xApiId'], 'QIVE');
    const apiKey = requireCred(
      credentials,
      ['apiKey', 'xApiKey', 'token'],
      'QIVE',
    );
    return {
      'X-API-ID': apiId,
      'X-API-KEY': apiKey,
      'X-Use-ApiGateway': 'always',
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
  }

  async testConnection(
    decryptedCredentials: Record<string, string>,
  ): Promise<{ ok: boolean; message?: string }> {
    try {
      const http = resolveFetch(this.deps);
      const res = await http(`${this.baseUrl()}/v2/dfe/nfe`, {
        method: 'POST',
        headers: this.authHeaders(decryptedCredentials),
        body: JSON.stringify({
          Fields: ['AccessKey'],
          Limit: 1,
          Filters: {
            Owners: [digitsOnly(decryptedCredentials.cnpj ?? '00000000000000')],
          },
        }),
      });
      if (!res.ok) {
        return { ok: false, message: `QIVE HTTP ${res.status}` };
      }
      return { ok: true, message: 'QIVE OK' };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'QIVE falhou',
      };
    }
  }

  async fetchSinceCursor(input: {
    cnpj: string;
    credentials: Record<string, string>;
    lastNsu: string | null;
    limit: number;
  }): Promise<FetchSinceCursorResult> {
    const http = resolveFetch(this.deps);
    const body: Record<string, unknown> = {
      Fields: ['AccessKey', 'Xml', 'EmissionDate', 'Status'],
      Limit: Math.min(500, Math.max(1, input.limit)),
      Filters: {
        Owners: [digitsOnly(input.cnpj)],
        OwnerRoles: ['receiver'],
      },
    };
    if (input.lastNsu) {
      body.Paginator = input.lastNsu;
    }

    const res = await http(`${this.baseUrl()}/v2/dfe/nfe`, {
      method: 'POST',
      headers: this.authHeaders(input.credentials),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`QIVE /v2/dfe/nfe HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      data?: Array<{
        AccessKey?: string;
        access_key?: string;
        Xml?: string;
        xml?: string;
        EmissionDate?: string;
      }>;
      Data?: Array<Record<string, unknown>>;
      paginator?: string | null;
      Paginator?: string | null;
      page?: { next?: string | null };
    };

    const rows = (json.data ?? json.Data ?? []) as Array<
      Record<string, unknown>
    >;
    const documents: CapturedDocument[] = [];
    for (const row of rows) {
      const accessKey = String(row.AccessKey ?? row.access_key ?? '');
      const xmlRaw = String(row.Xml ?? row.xml ?? '');
      let xmlUtf8 = xmlRaw;
      if (xmlRaw && !xmlRaw.includes('<')) {
        try {
          xmlUtf8 = Buffer.from(xmlRaw, 'base64').toString('utf8');
        } catch {
          xmlUtf8 = xmlRaw;
        }
      }
      if (!xmlUtf8.includes('<')) continue;
      documents.push({
        accessKey44: extractAccessKey(xmlUtf8, accessKey),
        docType: 'NFE',
        xmlUtf8,
        issuedAt: String(row.EmissionDate ?? new Date().toISOString()),
      });
    }

    const next =
      json.Paginator ??
      json.paginator ??
      json.page?.next ??
      null;

    return {
      documents,
      nextNsu: next,
      hasMore: Boolean(next),
    };
  }
}

/**
 * Focus NFe — docs públicas:
 * https://doc.focusnfe.com.br/reference/consultar_nfes_recebidas
 * https://doc.focusnfe.com.br/reference/consultar_nfe_recebida_individual_xml
 * https://doc.focusnfe.com.br/reference/autenticacao
 * Auth: HTTP Basic (token:) — senha vazia
 * Cursor: query `versao` + header X-Max-Version
 */
export class FocusNfeCaptureAdapter implements XmlCaptureAdapter {
  readonly provider = 'FOCUS_NFE' as const;

  constructor(private readonly deps: AdapterHttpDeps = {}) {}

  private baseUrl(): string {
    return (
      this.deps.baseUrl ??
      envBase('FOCUS_NFE_API_BASE_URL', 'https://api.focusnfe.com.br')
    );
  }

  private authHeader(credentials: Record<string, string>): string {
    const token = requireCred(
      credentials,
      ['token', 'apiToken', 'apiKey', 'accessToken'],
      'FOCUS_NFE',
    );
    return `Basic ${Buffer.from(`${token}:`, 'utf8').toString('base64')}`;
  }

  async testConnection(
    decryptedCredentials: Record<string, string>,
  ): Promise<{ ok: boolean; message?: string }> {
    try {
      const http = resolveFetch(this.deps);
      const cnpj = digitsOnly(
        decryptedCredentials.cnpj ?? decryptedCredentials.companyCnpj ?? '',
      );
      const url = new URL(`${this.baseUrl()}/v2/nfes_recebidas`);
      if (cnpj) url.searchParams.set('cnpj', cnpj);
      url.searchParams.set('versao', '0');
      const res = await http(url, {
        method: 'GET',
        headers: {
          Authorization: this.authHeader(decryptedCredentials),
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        return { ok: false, message: `FOCUS_NFE HTTP ${res.status}` };
      }
      return { ok: true, message: 'FOCUS_NFE OK' };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : 'FOCUS_NFE falhou',
      };
    }
  }

  async fetchSinceCursor(input: {
    cnpj: string;
    credentials: Record<string, string>;
    lastNsu: string | null;
    limit: number;
  }): Promise<FetchSinceCursorResult> {
    const http = resolveFetch(this.deps);
    const url = new URL(`${this.baseUrl()}/v2/nfes_recebidas`);
    url.searchParams.set('cnpj', digitsOnly(input.cnpj));
    url.searchParams.set('versao', input.lastNsu ?? '0');
    const res = await http(url, {
      method: 'GET',
      headers: {
        Authorization: this.authHeader(input.credentials),
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`FOCUS_NFE nfes_recebidas HTTP ${res.status}`);
    }
    const list = (await res.json()) as Array<{
      chave_nfe?: string;
      data_emissao?: string;
      versao?: number;
      nfe_completa?: boolean;
    }>;
    const maxVersionHeader = res.headers.get('X-Max-Version');
    const capped = list.slice(0, Math.max(1, input.limit));
    const documents: CapturedDocument[] = [];
    let maxVersao = Number(input.lastNsu ?? '0');

    for (const item of capped) {
      const chave = item.chave_nfe;
      if (!chave) continue;
      if (typeof item.versao === 'number' && item.versao > maxVersao) {
        maxVersao = item.versao;
      }
      const xmlRes = await http(
        `${this.baseUrl()}/v2/nfes_recebidas/${chave}.xml`,
        {
          method: 'GET',
          headers: {
            Authorization: this.authHeader(input.credentials),
            Accept: 'application/xml',
          },
        },
      );
      if (!xmlRes.ok) {
        throw new Error(`FOCUS_NFE xml HTTP ${xmlRes.status}`);
      }
      const xmlUtf8 = await xmlRes.text();
      documents.push({
        accessKey44: extractAccessKey(xmlUtf8, chave),
        docType: 'NFE',
        xmlUtf8,
        issuedAt: item.data_emissao ?? new Date().toISOString(),
      });
    }

    const nextFromHeader = maxVersionHeader
      ? Number(maxVersionHeader)
      : maxVersao;
    const nextNsu =
      nextFromHeader > Number(input.lastNsu ?? '0')
        ? String(nextFromHeader)
        : input.lastNsu;

    return {
      documents,
      nextNsu,
      hasMore: list.length >= 100 || list.length > capped.length,
    };
  }
}

/**
 * Nuvem Fiscal — docs públicas:
 * https://dev.nuvemfiscal.com.br/docs/api/
 * https://dev.nuvemfiscal.com.br/docs/distribuicao-nfe/
 * Auth: OAuth2 client_credentials (scope distribuicao-nfe)
 * Cursor: dist_nsu / ultimo_nsu
 */
export class NuvemFiscalCaptureAdapter implements XmlCaptureAdapter {
  readonly provider = 'NUVEM_FISCAL' as const;

  constructor(private readonly deps: AdapterHttpDeps = {}) {}

  private apiBase(): string {
    return (
      this.deps.baseUrl ??
      envBase('NUVEM_FISCAL_API_BASE_URL', 'https://api.nuvemfiscal.com.br')
    );
  }

  private authBase(): string {
    return envBase(
      'NUVEM_FISCAL_AUTH_BASE_URL',
      'https://auth.nuvemfiscal.com.br',
    );
  }

  private async accessToken(
    credentials: Record<string, string>,
  ): Promise<string> {
    if (credentials.accessToken) return credentials.accessToken;
    const clientId = requireCred(
      credentials,
      ['clientId', 'client_id'],
      'NUVEM_FISCAL',
    );
    const clientSecret = requireCred(
      credentials,
      ['clientSecret', 'client_secret'],
      'NUVEM_FISCAL',
    );
    const http = resolveFetch(this.deps);
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      scope: credentials.scope ?? 'distribuicao-nfe',
    });
    const res = await http(`${this.authBase()}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) {
      throw new Error(`NUVEM_FISCAL oauth HTTP ${res.status}`);
    }
    const json = (await res.json()) as { access_token?: string };
    if (!json.access_token) {
      throw new Error('NUVEM_FISCAL oauth sem access_token');
    }
    return json.access_token;
  }

  async testConnection(
    decryptedCredentials: Record<string, string>,
  ): Promise<{ ok: boolean; message?: string }> {
    try {
      await this.accessToken(decryptedCredentials);
      return { ok: true, message: 'NUVEM_FISCAL OK' };
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error ? error.message : 'NUVEM_FISCAL falhou',
      };
    }
  }

  async fetchSinceCursor(input: {
    cnpj: string;
    credentials: Record<string, string>;
    lastNsu: string | null;
    limit: number;
  }): Promise<FetchSinceCursorResult> {
    const http = resolveFetch(this.deps);
    const token = await this.accessToken(input.credentials);
    const ambiente =
      input.credentials.ambiente ??
      input.credentials.environment ??
      'producao';
    const createRes = await http(`${this.apiBase()}/distribuicao/nfe`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        cpf_cnpj: digitsOnly(input.cnpj),
        ambiente,
        tipo_consulta: 'dist-nsu',
        dist_nsu: Number(input.lastNsu ?? '0'),
        ignorar_tempo_espera: false,
      }),
    });
    if (!createRes.ok) {
      throw new Error(`NUVEM_FISCAL distribuicao HTTP ${createRes.status}`);
    }
    let dist = (await createRes.json()) as {
      id: string;
      status: string;
      ultimo_nsu?: number;
      max_nsu?: number;
      documentos?: Array<{
        id: string;
        nsu?: number;
        chave_acesso?: string;
        tipo_documento?: string;
        created_at?: string;
      }>;
    };

    let polls = 0;
    while (dist.status === 'processando' && polls < 10) {
      polls += 1;
      await new Promise((r) => setTimeout(r, 50));
      const poll = await http(
        `${this.apiBase()}/distribuicao/nfe/${dist.id}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
        },
      );
      if (!poll.ok) {
        throw new Error(`NUVEM_FISCAL poll HTTP ${poll.status}`);
      }
      dist = (await poll.json()) as typeof dist;
    }

    if (dist.status === 'erro') {
      throw new Error('NUVEM_FISCAL distribuição com status=erro');
    }

    const docsMeta = (dist.documentos ?? []).slice(
      0,
      Math.max(1, input.limit),
    );
    const documents: CapturedDocument[] = [];
    for (const meta of docsMeta) {
      const xmlRes = await http(
        `${this.apiBase()}/distribuicao/nfe/documentos/${meta.id}/xml`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/xml',
          },
        },
      );
      if (!xmlRes.ok) {
        throw new Error(`NUVEM_FISCAL xml HTTP ${xmlRes.status}`);
      }
      const xmlUtf8 = await xmlRes.text();
      documents.push({
        accessKey44: extractAccessKey(xmlUtf8, meta.chave_acesso),
        docType: mapDocType(meta.tipo_documento),
        xmlUtf8,
        issuedAt: meta.created_at ?? new Date().toISOString(),
      });
    }

    const nextNsu =
      dist.ultimo_nsu != null
        ? String(dist.ultimo_nsu)
        : dist.max_nsu != null
          ? String(dist.max_nsu)
          : input.lastNsu;

    return {
      documents,
      nextNsu,
      hasMore:
        dist.max_nsu != null &&
        dist.ultimo_nsu != null &&
        dist.ultimo_nsu < dist.max_nsu,
    };
  }
}

export type LiveCaptureAdapter =
  | SiegCaptureAdapter
  | QiveCaptureAdapter
  | FocusNfeCaptureAdapter
  | NuvemFiscalCaptureAdapter;

export function createLiveCaptureAdapter(
  provider: CaptureProvider,
  deps?: AdapterHttpDeps,
): LiveCaptureAdapter {
  switch (provider) {
    case 'SIEG':
      return new SiegCaptureAdapter(deps);
    case 'QIVE':
      return new QiveCaptureAdapter(deps);
    case 'FOCUS_NFE':
      return new FocusNfeCaptureAdapter(deps);
    case 'NUVEM_FISCAL':
      return new NuvemFiscalCaptureAdapter(deps);
    default: {
      const _exhaustive: never = provider;
      throw new Error(`Provedor não suportado: ${_exhaustive}`);
    }
  }
}
