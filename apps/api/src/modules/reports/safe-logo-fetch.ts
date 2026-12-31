import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import {
  Agent,
  fetch as undiciFetch,
  type Dispatcher,
  type RequestInfo as UndiciRequestInfo,
  type RequestInit as UndiciRequestInit,
} from 'undici';

import {
  isBlockedIp,
  stripIpv6Brackets,
} from '../../common/network/ssrf-ip-filter';

/** Reexportados para #68 / consumidores que importavam do módulo do logo. */
export { isBlockedIp, stripIpv6Brackets } from '../../common/network/ssrf-ip-filter';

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
