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

/**
 * Filtro SSRF reutilizável (#47 / #68): bloqueia IPv4 privados/especiais e
 * IPv6 nativos perigosos, inclusive IPv4 embutido em mapped/translated/NAT64/
 * 6to4/Teredo/compatível. Decisão pelos 8 grupos de 16 bits (não por regex).
 */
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
  // Zona (`%eth0`) ou forma percent-encoded de URL (`%25eth0`).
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
  // Mantém 192.0.0.0/16 (já bloqueava; #47 / PMO — não reduzir para /24).
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0) return true;
  if (a >= 224) return true;

  return false;
}

function isBlockedIpv6(ip: string): boolean {
  const groups = expandIpv6(ip);
  if (!groups) return true;

  const embedded = extractEmbeddedIpv4s(groups);
  if (embedded.length > 0) {
    return embedded.some((v4) => isBlockedIpv4(v4));
  }

  const first = groups[0] ?? 0;
  const second = groups[1] ?? 0;

  // ::1 e :: (já cobertos se interpretados como compatível 0.0.0.1 / 0.0.0.0,
  // mas mantemos checagem explícita para clareza).
  if (
    groups.every((g) => g === 0) ||
    (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1)
  ) {
    return true;
  }

  if ((first & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((first & 0xfe00) === 0xfc00) return true; // ULA fc00::/7
  if ((first & 0xff00) === 0xff00) return true; // multicast ff00::/8
  if (first === 0x2001 && second === 0x0db8) return true; // documentação

  return false;
}

/**
 * Extrai IPv4(s) embutido(s) a partir dos 8 grupos normalizados.
 * Ordem: mapped → translated → NAT64 /96 → NAT64 local /48 → 6to4 → Teredo → compatível.
 */
function extractEmbeddedIpv4s(groups: readonly number[]): string[] {
  const g = groups;

  // IPv4-mapped ::ffff:0:0/96 — 0:0:0:0:0:ffff:xxxx:xxxx
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0xffff
  ) {
    return [hextetsToIpv4(g[6] ?? 0, g[7] ?? 0)];
  }

  // IPv4-translated ::ffff:0:0:0/96 — 0:0:0:0:ffff:0:xxxx:xxxx
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0xffff &&
    g[5] === 0
  ) {
    return [hextetsToIpv4(g[6] ?? 0, g[7] ?? 0)];
  }

  // NAT64 well-known 64:ff9b::/96
  if (
    g[0] === 0x64 &&
    g[1] === 0xff9b &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0
  ) {
    return [hextetsToIpv4(g[6] ?? 0, g[7] ?? 0)];
  }

  // NAT64 local 64:ff9b:1::/48 (RFC 6052: v4 nos bits 48–63 e 72–87; u=0 nos 64–71)
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 0x1) {
    const u = ((g[4] ?? 0) >> 8) & 0xff;
    if (u === 0) {
      const a = ((g[3] ?? 0) >> 8) & 0xff;
      const b = (g[3] ?? 0) & 0xff;
      const c = (g[4] ?? 0) & 0xff;
      const d = ((g[5] ?? 0) >> 8) & 0xff;
      return [`${a}.${b}.${c}.${d}`];
    }
  }

  // 6to4 2002::/16 — IPv4 nos bits 16–47
  if (g[0] === 0x2002) {
    return [hextetsToIpv4(g[1] ?? 0, g[2] ?? 0)];
  }

  // Teredo 2001::/32 — servidor bits 32–63; cliente nos 32 finais (XOR 0xffffffff)
  if (g[0] === 0x2001 && g[1] === 0) {
    const server = hextetsToIpv4(g[2] ?? 0, g[3] ?? 0);
    const clientRawHi = g[6] ?? 0;
    const clientRawLo = g[7] ?? 0;
    const client = hextetsToIpv4(clientRawHi ^ 0xffff, clientRawLo ^ 0xffff);
    return [server, client];
  }

  // IPv4-compatível ::/96 (inclui ::a.b.c.d e ::hhhh:hhhh)
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0
  ) {
    return [hextetsToIpv4(g[6] ?? 0, g[7] ?? 0)];
  }

  return [];
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/**
 * Normaliza IPv6 em 8 grupos de 16 bits.
 * Aceita sufixo dotted-quad (`::ffff:127.0.0.1`) convertendo-o em 2 hextets.
 * Malformados (mais de um `::`, grupo > ffff, etc.) → null.
 */
function expandIpv6(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  if (!lower) return null;

  let working = lower;
  // Sufixo IPv4 dotted-quad → dois hextets (contagem correta com `::`).
  const dotted = working.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted?.[1] && dotted[2]) {
    const v4parts = dotted[2].split('.').map((p) => Number(p));
    if (
      v4parts.length !== 4 ||
      v4parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
    ) {
      return null;
    }
    const [a, b, c, d] = v4parts as [number, number, number, number];
    const hi = ((a << 8) | b).toString(16);
    const lo = ((c << 8) | d).toString(16);
    working = `${dotted[1]}${hi}:${lo}`;
  } else if (working.includes('.')) {
    return null;
  }

  const halves = working.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter((p) => p.length > 0) : [];
  const right =
    halves.length === 2 && halves[1]
      ? halves[1].split(':').filter((p) => p.length > 0)
      : [];

  // Sem `::`, precisam ser exatamente 8 grupos; com `::`, cabem no máximo 8.
  if (halves.length === 1) {
    if (left.length !== 8) return null;
  } else if (left.length + right.length > 8) {
    return null;
  }

  const missing = 8 - (left.length + right.length);
  const full = [
    ...left,
    ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'),
    ...right,
  ];
  if (full.length !== 8) return null;

  // Grupo vazio ou com >4 hex digits é inválido.
  if (full.some((h) => h.length === 0 || h.length > 4 || !/^[0-9a-f]+$/i.test(h))) {
    return null;
  }

  const nums = full.map((h) => Number.parseInt(h, 16));
  if (nums.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}
