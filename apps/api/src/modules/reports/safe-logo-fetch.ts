import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export const LOGO_MAX_BYTES = 2_000_000;
export const LOGO_FETCH_TIMEOUT_MS = 3_000;

export type SafeLogoFetchDeps = {
  fetchImpl?: typeof fetch;
  /** DNS lookup injetável (testes SSRF). */
  lookup?: (
    hostname: string,
  ) => Promise<Array<{ address: string; family: number }>>;
};

/**
 * Baixa logo de forma segura contra SSRF.
 * Aceita apenas `https:` e `data:image/...`.
 * Resolve DNS e bloqueia IPs privados/loopback/link-local (IPv4 e IPv6).
 * `redirect: 'error'` — não segue redirects.
 * Lê o corpo em stream e aborta acima de 2 MB.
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

  // Hostname literal IP
  if (isIP(hostname) && isBlockedIp(hostname)) {
    return null;
  }

  const lookupFn =
    deps.lookup ??
    (async (host: string) => {
      const rows = await dnsLookup(host, { all: true, verbatim: true });
      return rows.map((r) => ({ address: r.address, family: r.family }));
    });

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookupFn(hostname);
  } catch {
    return null;
  }
  if (addresses.length === 0) return null;
  for (const row of addresses) {
    if (isBlockedIp(row.address)) {
      return null;
    }
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOGO_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(parsed.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: { Accept: 'image/*,*/*;q=0.8' },
    });
    if (!res.ok || !res.body) return null;

    const contentType = res.headers.get('content-type') ?? '';
    if (
      contentType &&
      !contentType.toLowerCase().startsWith('image/') &&
      !contentType.toLowerCase().includes('octet-stream')
    ) {
      // Ainda pode ser imagem sem content-type correto; só rejeita HTML óbvio.
      if (contentType.toLowerCase().includes('text/html')) return null;
    }

    const bytes = await readBodyWithLimit(res, LOGO_MAX_BYTES);
    if (!bytes || bytes.byteLength === 0) return null;
    return bytes;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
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

  // Prefer streaming quando disponível.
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
    return Buffer.concat(chunks.map((c) => Buffer.from(c)), total);
  }

  // Fallback (sem stream): checa Content-Length quando presente.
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
  const ip = normalizeIp(address);
  if (!ip) return true;

  if (ip.includes(':')) {
    return isBlockedIpv6(ip);
  }
  return isBlockedIpv4(ip);
}

function normalizeIp(address: string): string {
  const trimmed = address.trim().toLowerCase();
  if (!trimmed) return '';
  // Remove zona IPv6 (%eth0)
  const withoutZone = trimmed.split('%')[0] ?? trimmed;
  return withoutZone;
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];

  // 0.0.0.0/8
  if (a === 0) return true;
  // 10.0.0.0/8
  if (a === 10) return true;
  // 127.0.0.0/8 loopback
  if (a === 127) return true;
  // 169.254.0.0/16 link-local (inclui metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16
  if (a === 192 && b === 168) return true;
  // 100.64.0.0/10 CGNAT
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 192.0.0.0/24, 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 docs/special
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0) return true;
  // multicast / reserved
  if (a >= 224) return true;

  return false;
}

function isBlockedIpv6(ip: string): boolean {
  // IPv4-mapped / IPv4-compatible
  const mapped = extractIpv4FromMappedIpv6(ip);
  if (mapped) {
    return isBlockedIpv4(mapped);
  }

  // ::1 loopback
  if (ip === '::1') return true;
  // :: / unspecified
  if (ip === '::' || ip === '0:0:0:0:0:0:0:0') return true;

  const expanded = expandIpv6(ip);
  if (!expanded) return true;
  const first = expanded[0] ?? 0;
  const second = expanded[1] ?? 0;

  // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfe80) return true;
  // fc00::/7 unique local
  if ((first & 0xfe00) === 0xfc00) return true;
  // ff00::/8 multicast
  if ((first & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 documentation
  if (first === 0x2001 && second === 0x0db8) return true;

  return false;
}

function extractIpv4FromMappedIpv6(ip: string): string | null {
  // ::ffff:127.0.0.1 or ::ffff:7f00:1
  const dotted = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (dotted?.[1]) return dotted[1];

  const hex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hex?.[1] && hex[2]) {
    const hi = Number.parseInt(hex[1], 16);
    const lo = Number.parseInt(hex[2], 16);
    if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null;
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }

  // ::127.0.0.1 (deprecated IPv4-compatible)
  const compat = ip.match(/^::(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (compat?.[1]) return compat[1];

  return null;
}

function expandIpv6(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  if (lower.includes('.')) {
    // Already handled mapped forms above; reject mixed here.
    return null;
  }
  const halves = lower.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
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
