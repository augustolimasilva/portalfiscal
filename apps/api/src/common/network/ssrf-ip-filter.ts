/**
 * Filtro SSRF de IP reutilizável (#47 / #68).
 *
 * Bloqueia IPv4 privados/especiais e IPv6 nativos perigosos, inclusive IPv4
 * embutido em mapped / translated / NAT64 / 6to4 / Teredo / compatível.
 * Decisão pelos 8 grupos de 16 bits (não por regex sobre o texto).
 * Formas inválidas → fail-closed (`true` = bloqueado).
 */

/** Octeto IPv4 decimal canônico: `0` ou `1`–`255` sem zero à esquerda. */
const IPV4_OCTET_RE = /^(0|[1-9]\d{0,2})$/;

/** Remove colchetes de hostname IPv6 literal (`[::1]` → `::1`). */
export function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

/**
 * Retorna `true` quando o endereço NÃO deve ser usado em fetch/connect outbound
 * (privado, especial, malformado ou com IPv4 embutido bloqueado).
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

/**
 * Parse canônico de IPv4 dotted-quad.
 * Rejeita octal (`0177`), espaços, vazios e quantidade ≠ 4.
 */
function parseCanonicalIpv4(
  ip: string,
): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!IPV4_OCTET_RE.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums as [number, number, number, number];
}

function isBlockedIpv4(ip: string): boolean {
  const parts = parseCanonicalIpv4(ip);
  // Fail-closed: qualquer forma inválida é bloqueada.
  if (!parts) return true;
  const [a, b, c] = parts;

  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  // Mantém 192.0.0.0/16 (já bloqueava; #47 / PMO — não reduzir para /24).
  if (a === 192 && b === 0) return true;
  // 6to4 Relay Anycast (RFC 3068 / RFC 7526) — O1.
  if (a === 192 && b === 88 && c === 99) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0) return true;
  if (a >= 224) return true;

  return false;
}

function isBlockedIpv6(ip: string): boolean {
  const groups = expandIpv6(ip);
  if (!groups) return true;

  const embedded = extractEmbeddedIpv4s(groups);
  if (embedded === 'blocked') return true;
  if (embedded.length > 0) {
    return embedded.some((v4) => isBlockedIpv4(v4));
  }

  const first = groups[0] ?? 0;
  const second = groups[1] ?? 0;

  // ::1 e :: (também cobertos como compatível 0.0.0.1 / 0.0.0.0).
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
 * `'blocked'` = fail-closed sem IPv4 extraível válido (ex.: NAT64 local u≠0).
 */
function extractEmbeddedIpv4s(
  groups: readonly number[],
): string[] | 'blocked' {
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
    if (u !== 0) {
      // O2: prefixo local com u≠0 → fail-closed.
      return 'blocked';
    }
    const a = ((g[3] ?? 0) >> 8) & 0xff;
    const b = (g[3] ?? 0) & 0xff;
    const c = (g[4] ?? 0) & 0xff;
    const d = ((g[5] ?? 0) >> 8) & 0xff;
    return [`${a}.${b}.${c}.${d}`];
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
 * Parte de hextets à esquerda/direita de `::`.
 * Segmento vazio (fora do próprio `::`) → malformado.
 */
function splitHextetPart(part: string): string[] | null {
  if (part === '') return [];
  const segs = part.split(':');
  if (segs.some((s) => s.length === 0)) return null;
  return segs;
}

/**
 * Normaliza IPv6 em 8 grupos de 16 bits.
 * Aceita sufixo dotted-quad canônico (`::ffff:127.0.0.1`) → 2 hextets.
 * Malformados (`:::`, `:` inicial/final, `::` com 8 grupos, grupo inválido) → null.
 */
function expandIpv6(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  if (!lower) return null;

  let working = lower;
  // Sufixo IPv4 dotted-quad → dois hextets (contagem correta com `::`).
  const dotted = working.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted?.[1] && dotted[2]) {
    const v4 = parseCanonicalIpv4(dotted[2]);
    if (!v4) return null;
    const [a, b, c, d] = v4;
    const hi = ((a << 8) | b).toString(16);
    const lo = ((c << 8) | d).toString(16);
    working = `${dotted[1]}${hi}:${lo}`;
  } else if (working.includes('.')) {
    return null;
  }

  const halves = working.split('::');
  if (halves.length > 2) return null;

  const left = splitHextetPart(halves[0] ?? '');
  if (left === null) return null;
  const right =
    halves.length === 2 ? splitHextetPart(halves[1] ?? '') : [];
  if (right === null) return null;

  if (halves.length === 1) {
    // Sem compressão: exatamente 8 grupos.
    if (left.length !== 8) return null;
  } else {
    // Com `::`: precisa comprimir ao menos 1 grupo (RFC 4291).
    if (left.length + right.length >= 8) return null;
  }

  const missing = 8 - (left.length + right.length);
  const full = [
    ...left,
    ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'),
    ...right,
  ];
  if (full.length !== 8) return null;

  // Cada grupo: 1–4 hex digits.
  if (full.some((h) => h.length < 1 || h.length > 4 || !/^[0-9a-f]+$/i.test(h))) {
    return null;
  }

  const nums = full.map((h) => Number.parseInt(h, 16));
  if (nums.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}
