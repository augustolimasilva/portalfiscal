import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  Agent,
  fetch as undiciFetch,
  type Dispatcher,
  type RequestInfo as UndiciRequestInfo,
  type RequestInit as UndiciRequestInit,
} from 'undici';

export const LOGO_MAX_BYTES = 2_000_000;
export const LOGO_FETCH_TIMEOUT_MS = 3_000;

export type LogoDnsAddress = { address: string; family: number };

/** Assinatura compatível com `dns.lookup` / undici `connect.lookup` (Node 22 `all`). */
export type PinnedConnectLookup = (
  hostname: string,
  options: unknown,
  callback: (
    err: Error | null,
    addressOrList: string | LogoDnsAddress[],
    family?: number,
  ) => void,
) => void;

export type SafeLogoFetchDeps = {
  /**
   * Substitui o HTTP após a validação DNS (testes de redirect/corpo).
   * Em produção não é usado — o fetch passa por Agent com IP pinado.
   */
  fetchImpl?: typeof fetch;
  /** DNS lookup injetável (validação SSRF). Chamado uma vez por URL. */
  lookup?: (hostname: string) => Promise<LogoDnsAddress[]>;
  /** undici fetch injetável (testes N1-R3). */
  undiciFetch?: (
    input: UndiciRequestInfo,
    init?: UndiciRequestInit,
  ) => Promise<Response>;
  /** Constrói o lookup de connect a partir dos IPs já validados. */
  buildConnectLookup?: (addresses: readonly LogoDnsAddress[]) => PinnedConnectLookup;
  /**
   * Cria o Agent undici (testes: self-signed com `rejectUnauthorized: false`).
   * Em produção: `new Agent({ connect: { lookup } })`.
   */
  createAgent?: (connectLookup: PinnedConnectLookup) => Agent;
};

/**
 * Baixa logo de forma segura contra SSRF (incl. DNS rebinding).
 * Aceita apenas `https:` e `data:image/...`.
 * Resolve DNS uma vez, exige que todos os IPs sejam públicos, e conecta
 * somente a esses IPs via `undici.Agent({ connect: { lookup } })`
 * (Host/SNI continuam no hostname original).
 * `redirect: 'error'`; corpo em stream com limite 2 MB.
 */
export async function safeFetchLogoImage(
  logoUrl: string | null | undefined,
  deps: SafeLogoFetchDeps = {},
): Promise<Buffer | null> {
  if (!logoUrl) return null;

  if (logoUrl.startsWith('data:image/')) {
    return parseDataImage(logoUrl);
  }

  let parsed: URL;
  try {
    parsed = new URL(logoUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const hostname = parsed.hostname;
  if (!hostname || hostname.toLowerCase() === 'localhost') {
    return null;
  }

  // Hostname literal IP (WHATWG pode omitir colchetes; remove se presentes).
  const ipLiteral = stripIpv6Brackets(hostname);
  if (isIP(ipLiteral)) {
    if (isBlockedIp(ipLiteral)) return null;
  }

  const lookupFn =
    deps.lookup ??
    (async (host: string) => {
      const rows = await dnsLookup(host, { all: true, verbatim: true });
      return rows.map((r) => ({ address: r.address, family: r.family }));
    });

  let addresses: LogoDnsAddress[];
  try {
    addresses = await lookupFn(hostname);
  } catch {
    return null;
  }
  if (addresses.length === 0) return null;

  // Todos os IPs resolvidos precisam ser públicos (IPv4 e IPv6).
  const pinned: LogoDnsAddress[] = [];
  for (const row of addresses) {
    const addr = stripIpv6Brackets(row.address);
    if (isBlockedIp(addr)) {
      return null;
    }
    pinned.push({
      address: addr,
      family: row.family === 6 || addr.includes(':') ? 6 : 4,
    });
  }

  const buildLookup = deps.buildConnectLookup ?? createPinnedConnectLookup;
  const connectLookup = buildLookup(pinned);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOGO_FETCH_TIMEOUT_MS);
  let agent: Agent | undefined;
  try {
    // Caminho de teste legado: fetchImpl após validação (sem rede real).
    if (deps.fetchImpl) {
      const res = await deps.fetchImpl(parsed.toString(), {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'image/*,*/*;q=0.8' },
      });
      return await consumeLogoResponse(res);
    }

    // Produção / N1-R3: undici com lookup pinado — não reconsulta DNS.
    const createAgent =
      deps.createAgent ??
      ((lookupFn: PinnedConnectLookup) =>
        new Agent({
          connect: {
            // undici tipa LookupFunction de forma estrita; nossa assinatura cobre `all`.
            lookup: lookupFn as never,
          },
        }));
    agent = createAgent(connectLookup);
    const requestFetch = deps.undiciFetch ?? undiciFetch;
    const res = (await requestFetch(parsed.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      dispatcher: agent as Dispatcher,
      headers: { Accept: 'image/*,*/*;q=0.8' },
    })) as Response;

    return await consumeLogoResponse(res);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (agent) {
      try {
        await agent.close();
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Lookup de connect que só devolve IPs já validados (anti DNS rebinding).
 * Nunca chama o resolvedor de sistema de novo.
 *
 * Node 22 (`autoSelectFamily`) chama o lookup com `options.all === true` e
 * espera `callback(null, Array<{ address, family }>)`. Com `all` falso,
 * usa a forma clássica `callback(null, address, family)`.
 */
export function createPinnedConnectLookup(
  addresses: readonly LogoDnsAddress[],
): PinnedConnectLookup {
  const frozen = addresses.map((a) => ({
    address: stripIpv6Brackets(a.address),
    family: a.family === 6 || a.address.includes(':') ? 6 : 4,
  }));

  return (_hostname, options, callback) => {
    if (frozen.length === 0) {
      callback(new Error('Nenhum IP pinado para conexão'), '');
      return;
    }

    // Conjunto pinado já passou pela validação SSRF; não reconsultar DNS.
    // Ainda recusa se algum IP pinado for privado (defesa em profundidade).
    for (const row of frozen) {
      if (isBlockedIp(row.address)) {
        callback(new Error('IP pinado bloqueado'), '');
        return;
      }
    }

    const familyHint = extractFamilyHint(options);
    const candidates =
      familyHint === 4 || familyHint === 6
        ? frozen.filter((a) => a.family === familyHint)
        : frozen;
    const list = candidates.length > 0 ? candidates : frozen;

    if (optionsWantsAll(options)) {
      callback(
        null,
        list.map((a) => ({ address: a.address, family: a.family })),
      );
      return;
    }

    const pick = list[0];
    if (!pick) {
      callback(new Error('Nenhum IP pinado para conexão'), '');
      return;
    }
    callback(null, pick.address, pick.family);
  };
}

/** Remove colchetes de hostname IPv6 literal (`[::1]` → `::1`). */
export function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function extractFamilyHint(options: unknown): number {
  if (typeof options === 'number') return options;
  if (options && typeof options === 'object' && 'family' in options) {
    const family = (options as { family?: number }).family;
    return typeof family === 'number' ? family : 0;
  }
  return 0;
}

function optionsWantsAll(options: unknown): boolean {
  return Boolean(
    options &&
      typeof options === 'object' &&
      'all' in options &&
      (options as { all?: boolean }).all === true,
  );
}

async function consumeLogoResponse(res: Response): Promise<Buffer | null> {
  if (!res.ok || !res.body) return null;

  const contentType = res.headers.get('content-type') ?? '';
  if (
    contentType &&
    !contentType.toLowerCase().startsWith('image/') &&
    !contentType.toLowerCase().includes('octet-stream')
  ) {
    if (contentType.toLowerCase().includes('text/html')) return null;
  }

  const bytes = await readBodyWithLimit(res, LOGO_MAX_BYTES);
  if (!bytes || bytes.byteLength === 0) return null;
  return bytes;
}

function parseDataImage(logoUrl: string): Buffer | null {
  const comma = logoUrl.indexOf(',');
  if (comma < 0) return null;
  const meta = logoUrl.slice(0, comma).toLowerCase();
  if (!meta.startsWith('data:image/')) return null;
  const base64 = logoUrl.slice(comma + 1);
  if (!base64) return null;
  try {
    const buf = Buffer.from(base64, 'base64');
    if (buf.byteLength === 0 || buf.byteLength > LOGO_MAX_BYTES) return null;
    return buf;
  } catch {
    return null;
  }
}

async function readBodyWithLimit(
  res: Response,
  maxBytes: number,
): Promise<Buffer | null> {
  const body = res.body;
  if (!body) return null;

  if (typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(
      chunks.map((c) => Buffer.from(c)),
      total,
    );
  }

  const lenHeader = res.headers.get('content-length');
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) return null;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > maxBytes) return null;
  return buf;
}

/** Exportado para testes unitários. */
export function isBlockedIp(address: string): boolean {
  const ip = normalizeIp(stripIpv6Brackets(address));
  if (!ip) return true;

  if (ip.includes(':')) {
    return isBlockedIpv6(ip);
  }
  return isBlockedIpv4(ip);
}

function normalizeIp(address: string): string {
  const trimmed = address.trim().toLowerCase();
  if (!trimmed) return '';
  const withoutZone = trimmed.split('%')[0] ?? trimmed;
  return withoutZone;
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];

  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0) return true;
  if (a >= 224) return true;

  return false;
}

function isBlockedIpv6(ip: string): boolean {
  const mapped = extractIpv4FromMappedIpv6(ip);
  if (mapped) {
    return isBlockedIpv4(mapped);
  }

  if (ip === '::1') return true;
  if (ip === '::' || ip === '0:0:0:0:0:0:0:0') return true;

  const expanded = expandIpv6(ip);
  if (!expanded) return true;
  const first = expanded[0] ?? 0;
  const second = expanded[1] ?? 0;

  if ((first & 0xffc0) === 0xfe80) return true;
  if ((first & 0xfe00) === 0xfc00) return true;
  if ((first & 0xff00) === 0xff00) return true;
  if (first === 0x2001 && second === 0x0db8) return true;

  return false;
}

function extractIpv4FromMappedIpv6(ip: string): string | null {
  const dotted = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (dotted?.[1]) return dotted[1];

  const hex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hex?.[1] && hex[2]) {
    const hi = Number.parseInt(hex[1], 16);
    const lo = Number.parseInt(hex[2], 16);
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null;
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }

  const compat = ip.match(/^::(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (compat?.[1]) return compat[1];

  return null;
}

function expandIpv6(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  if (lower.includes('.')) {
    return null;
  }
  const halves = lower.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right =
    halves.length === 2 && halves[1]
      ? halves[1].split(':').filter(Boolean)
      : [];
  if (left.length + right.length > 8) return null;
  const missing = 8 - (left.length + right.length);
  const full = [
    ...left,
    ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'),
    ...right,
  ];
  if (full.length !== 8) return null;
  const nums = full.map((h) => Number.parseInt(h || '0', 16));
  if (nums.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}
