import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Agent, fetch as undiciFetch } from 'undici';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  LOGO_MAX_BYTES,
  createPinnedConnectLookup,
  isBlockedIp,
  safeFetchLogoImage,
  stripIpv6Brackets,
  type LogoDnsAddress,
} from './safe-logo-fetch';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** IPv4s cobertos por isBlockedIpv4 (CA-47.9). */
const BLOCKED_V4_SAMPLES = [
  '100.64.0.1',
  '192.0.0.1',
  '192.0.1.1', // 192.0.0.0/16 (mantido)
  '198.18.0.1',
  '198.51.100.1',
  '203.0.113.1',
  '0.0.0.0',
  '10.0.0.1',
  '172.16.0.1',
  '192.168.0.1',
  '169.254.169.254',
  '224.0.0.1',
  '127.0.0.1',
] as const;

function ipv4ToHextets(ip: string): { hi: string; lo: string; dotted: string } {
  const [a, b, c, d] = ip.split('.').map((p) => Number(p)) as [
    number,
    number,
    number,
    number,
  ];
  const hi = ((a << 8) | b).toString(16);
  const lo = ((c << 8) | d).toString(16);
  return { hi, lo, dotted: ip };
}

function embedForms(ip: string): string[] {
  const { hi, lo, dotted } = ipv4ToHextets(ip);
  const [a, b, c, d] = ip.split('.').map((p) => Number(p)) as [
    number,
    number,
    number,
    number,
  ];
  // NAT64 local /48 (RFC 6052): g3=hi, g4=(u<<8)|c com u=0, g5=d<<8
  const nat64Local = `64:ff9b:1:${hi}:${c.toString(16)}:${(d << 8).toString(16)}::`;

  // Teredo: cliente = ip → últimos 32 bits = ip XOR 0xff por octeto
  const rawHi = (((a ^ 0xff) << 8) | (b ^ 0xff)).toString(16);
  const rawLo = (((c ^ 0xff) << 8) | (d ^ 0xff)).toString(16);
  const teredo = `2001:0:4136:e378:8000:63bf:${rawHi}:${rawLo}`;

  return [
    `0:0:0:0:0:ffff:${hi}:${lo}`,
    `::ffff:${dotted}`,
    `::ffff:${hi}:${lo}`,
    `::ffff:0:${hi}:${lo}`,
    `::ffff:0:${dotted}`,
    `64:ff9b::${hi}:${lo}`,
    nat64Local,
    `2002:${hi}:${lo}::`,
    teredo,
    `::${dotted}`,
    `::${hi}:${lo}`,
  ];
}

describe('isBlockedIp — formas IPv6 embutidas (#47)', () => {
  it('CA-47.2 — formas embutidas com IPv4 público → false', () => {
    const allowed = [
      '2002:0808:0808::',
      '64:ff9b::808:808',
      '64:ff9b:1:808:8:800::',
      '::ffff:8.8.8.8',
      '0:0:0:0:0:ffff:808:808',
      '::ffff:0:808:808',
      '2001:0:4136:e378:8000:63bf:f7f7:f7f7', // Teredo cliente 8.8.8.8
    ];
    for (const addr of allowed) {
      expect(isBlockedIp(addr), addr).toBe(false);
    }
  });

  it('CA-47.3 — casos literais do corpo final → true', () => {
    expect(isBlockedIp('0:0:0:0:0:ffff:7f00:1')).toBe(true);
    expect(isBlockedIp('64:ff9b::7f00:1')).toBe(true);
    expect(isBlockedIp('2002:7f00:1::')).toBe(true);
  });

  it('CA-47.4 — IPv4-mapped em qualquer grafia → true', () => {
    for (const addr of [
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '0:0:0:0:0:ffff:127.0.0.1',
      '0:0:0:0:0:FFFF:7F00:1',
    ]) {
      expect(isBlockedIp(addr), addr).toBe(true);
    }
  });

  it('CA-47.5 — IPv4-translated → true', () => {
    expect(isBlockedIp('::ffff:0:7f00:1')).toBe(true);
    expect(isBlockedIp('::ffff:0:127.0.0.1')).toBe(true);
  });

  it('CA-47.6 — NAT64 local /48 → true', () => {
    expect(isBlockedIp('64:ff9b:1:7f00:0:100::')).toBe(true); // 127.0.0.1
    expect(isBlockedIp('64:ff9b:1:a9fe:a9:fe00::')).toBe(true); // 169.254.169.254
  });

  it('CA-47.7 — Teredo (cliente invertido) → true', () => {
    expect(isBlockedIp('2001:0:4136:e378:8000:63bf:80ff:fffe')).toBe(true); // 127.0.0.1
    expect(isBlockedIp('2001:0:4136:e378:8000:63bf:9bbf:fffe')).toBe(true); // 100.64.0.1
  });

  it('CA-47.8 — IPv4-compatível → true; ::1 e :: bloqueados', () => {
    expect(isBlockedIp('::127.0.0.1')).toBe(true);
    expect(isBlockedIp('::7f00:1')).toBe(true);
    expect(isBlockedIp('::a00:1')).toBe(true); // 10.0.0.1
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('::')).toBe(true);
  });

  it('CA-47.9 — todas as faixas isBlockedIpv4 em cada forma embutida', () => {
    for (const v4 of BLOCKED_V4_SAMPLES) {
      for (const form of embedForms(v4)) {
        expect(isBlockedIp(form), `${form} (${v4})`).toBe(true);
      }
    }
  });

  it('CA-47.10 — maiúsculas e zona → true', () => {
    const cases = [
      '0:0:0:0:0:FFFF:7F00:1%eth0',
      '64:FF9B::7F00:1%25eth0',
      '::FFFF:127.0.0.1%eth0',
      '2002:7F00:1::%eth0',
      '2001:0:4136:E378:8000:63BF:80FF:FFFE%wlan0',
    ];
    for (const addr of cases) {
      expect(isBlockedIp(addr), addr).toBe(true);
    }
  });

  it('CA-47.11 — zeros à esquerda nos grupos; malformados → true', () => {
    expect(isBlockedIp('0064:ff9b:0000:0000:0000:0000:7f00:0001')).toBe(true);
    expect(isBlockedIp('2002:7f00:0001::')).toBe(true);
    // mais de um ::
    expect(isBlockedIp('1::2::3')).toBe(true);
    // grupo acima de ffff
    expect(isBlockedIp('::gggg')).toBe(true);
    expect(isBlockedIp('::10000:1')).toBe(true);
  });

  it('CA-47.13 — faixas IPv6 nativas continuam bloqueadas', () => {
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('::')).toBe(true);
    expect(isBlockedIp('fe80::1')).toBe(true);
    expect(isBlockedIp('fc00::1')).toBe(true);
    expect(isBlockedIp('fd12:3456:789a::1')).toBe(true);
    expect(isBlockedIp('ff00::1')).toBe(true);
    expect(isBlockedIp('2001:db8::1')).toBe(true);
  });

  it('CA-47.14 — 192.0.0.0/16 mantido (não só /24)', () => {
    expect(isBlockedIp('192.0.1.1')).toBe(true);
    expect(isBlockedIp('192.0.0.1')).toBe(true);
    expect(isBlockedIp('::ffff:192.0.1.1')).toBe(true);
    expect(isBlockedIp('2002:c000:101::')).toBe(true); // 192.0.1.1 via 6to4
  });

  it('CA-47.23 — isBlockedIp exportado e aplicável fora do fluxo do logo', () => {
    expect(typeof isBlockedIp).toBe('function');
    expect(isBlockedIp('8.8.8.8')).toBe(false);
    expect(isBlockedIp('0:0:0:0:0:ffff:7f00:1')).toBe(true);
  });
});

describe('safeFetchLogoImage (SSRF)', () => {
  it('aceita data:image', async () => {
    const dataUrl = `data:image/png;base64,${TINY_PNG.toString('base64')}`;
    const buf = await safeFetchLogoImage(dataUrl);
    expect(buf?.equals(TINY_PNG)).toBe(true);
  });

  it('rejeita http:', async () => {
    const fetchImpl = vi.fn();
    const buf = await safeFetchLogoImage('http://cdn.example/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(buf).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('bloqueia loopback 127.0.0.1', async () => {
    const fetchImpl = vi.fn();
    const buf = await safeFetchLogoImage('https://evil.local/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
    });
    expect(buf).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('bloqueia link-local 169.254.169.254', async () => {
    const fetchImpl = vi.fn();
    const buf = await safeFetchLogoImage('https://meta.example/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [{ address: '169.254.169.254', family: 4 }],
    });
    expect(buf).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('bloqueia faixas privadas 10/8, 172.16/12 e 192.168/16', async () => {
    for (const address of ['10.0.0.5', '172.16.1.1', '192.168.0.10']) {
      const fetchImpl = vi.fn();
      const buf = await safeFetchLogoImage('https://intranet.example/logo.png', {
        fetchImpl: fetchImpl as typeof fetch,
        lookup: async () => [{ address, family: 4 }],
      });
      expect(buf).toBeNull();
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('bloqueia IPv6 loopback e link-local', async () => {
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('fe80::1')).toBe(true);
    expect(isBlockedIp('fc00::1')).toBe(true);

    const fetchImpl = vi.fn();
    const buf = await safeFetchLogoImage('https://v6.example/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [{ address: '::1', family: 6 }],
    });
    expect(buf).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('bloqueia IPv4-mapeado em IPv6 (::ffff:127.0.0.1)', async () => {
    expect(isBlockedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIp('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedIp('::ffff:10.1.2.3')).toBe(true);
  });

  it('O2: rejeita URL com IPv6 literal em colchetes (loopback)', async () => {
    expect(stripIpv6Brackets('[::1]')).toBe('::1');
    expect(isBlockedIp('[::1]')).toBe(true);

    const fetchImpl = vi.fn();
    const buf = await safeFetchLogoImage('https://[::1]/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(buf).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('não segue redirect (redirect: error)', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      throw new TypeError('redirect mode is set to error');
    });
    const buf = await safeFetchLogoImage('https://cdn.example/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(buf).toBeNull();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('aborta corpo acima de 2 MB durante o stream', async () => {
    const oversized = LOGO_MAX_BYTES + 100;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new Uint8Array(64 * 1024).fill(1);
        let sent = 0;
        while (sent < oversized) {
          const remaining = oversized - sent;
          const piece =
            remaining >= chunk.byteLength ? chunk : chunk.subarray(0, remaining);
          controller.enqueue(piece);
          sent += piece.byteLength;
        }
        controller.close();
      },
    });
    const fetchImpl = vi.fn(async () => {
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    });
    const buf = await safeFetchLogoImage('https://cdn.example/big.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(buf).toBeNull();
  });

  it('aceita https com IP público e imagem pequena', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe('error');
      return new Response(TINY_PNG, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    });
    const buf = await safeFetchLogoImage('https://cdn.example/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(buf?.equals(TINY_PNG)).toBe(true);
  });

  it('CA-47.15 — formas alternativas de IPv4 na URL normalizam e bloqueiam', async () => {
    const fetchImpl = vi.fn();
    for (const host of [
      '2130706433',
      '0x7f000001',
      '0177.0.0.1',
      '127.1',
      '0x7f.1',
    ]) {
      // WHATWG URL pode rejeitar alguns; o importante é não baixar.
      let url: string;
      try {
        url = new URL(`https://${host}/logo.png`).toString();
      } catch {
        continue;
      }
      const buf = await safeFetchLogoImage(url, {
        fetchImpl: fetchImpl as typeof fetch,
      });
      expect(buf, host).toBeNull();
    }
    // IPv6 expandido em colchetes: parser comprime; filtro ainda bloqueia.
    const mapped = await safeFetchLogoImage(
      'https://[0:0:0:0:0:ffff:7f00:1]/logo.png',
      { fetchImpl: fetchImpl as typeof fetch },
    );
    expect(mapped).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('CA-47.16 — DNS que resolve para forma embutida bloqueada → null', async () => {
    for (const address of [
      '0:0:0:0:0:ffff:7f00:1',
      '64:ff9b::a00:1',
      '2002:c0a8:1::',
    ]) {
      const fetchImpl = vi.fn();
      const buf = await safeFetchLogoImage('https://cdn.example/logo.png', {
        fetchImpl: fetchImpl as typeof fetch,
        lookup: async () => [{ address, family: 6 }],
      });
      expect(buf, address).toBeNull();
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('QA B1 — DNS com IPv4 octal/não canônico → null (sem fetch)', async () => {
    for (const address of ['0177.0.0.1', '012.0.0.1']) {
      const fetchImpl = vi.fn();
      const buf = await safeFetchLogoImage('https://evil.example/logo.png', {
        fetchImpl: fetchImpl as typeof fetch,
        lookup: async () => [{ address, family: 4 }],
      });
      expect(buf, address).toBeNull();
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it('QA B1 — isBlockedIp direto rejeita octetos não canônicos', () => {
    expect(isBlockedIp('0177.0.0.1')).toBe(true);
    expect(isBlockedIp('012.0.0.1')).toBe(true);
    expect(isBlockedIp('1..1.1')).toBe(true);
    expect(isBlockedIp('1.2.3.')).toBe(true);
    expect(isBlockedIp('8. 8.8.8')).toBe(true);
    expect(isBlockedIp('::ffff:012.0.0.1')).toBe(true);
  });

  it('QA B2/O1/O2 — malformados v6, 192.88.99/24 e NAT64 u≠0', () => {
    expect(isBlockedIp('2001:4860:::8888')).toBe(true);
    expect(isBlockedIp(':2001:4860:4860::8888')).toBe(true);
    expect(isBlockedIp('2001:4860:4860::8888:')).toBe(true);
    expect(isBlockedIp('2001:4860:4860:0::0:0:0:8888')).toBe(true);
    expect(isBlockedIp('192.88.99.0')).toBe(true);
    expect(isBlockedIp('192.88.99.1')).toBe(true);
    expect(isBlockedIp('192.88.99.255')).toBe(true);
    expect(isBlockedIp('64:ff9b:1:7f00:0100:100::')).toBe(true);
  });

  it('CA-47.17 — lista mista (público + embutido bloqueado) → null', async () => {
    const fetchImpl = vi.fn();
    const buf = await safeFetchLogoImage('https://cdn.example/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '64:ff9b::7f00:1', family: 6 },
      ],
    });
    expect(buf).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('CA-47.18 — DNS rebinding: connect usa só IP validado; lookup fixado recusa embutido', async () => {
    let validationCalls = 0;
    const connectIps: string[] = [];

    const lookup = vi.fn(async (_hostname?: string) => {
      validationCalls += 1;
      if (validationCalls === 1) {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      return [{ address: '169.254.169.254', family: 4 }];
    });

    let connectLookup = createPinnedConnectLookup([
      { address: '93.184.216.34', family: 4 },
    ]);

    const buf = await safeFetchLogoImage('https://cdn.example/logo.png', {
      lookup,
      buildConnectLookup: (addresses) => {
        const pinned = createPinnedConnectLookup(addresses);
        connectLookup = (hostname, options, callback) => {
          pinned(hostname, options, (err, address, family) => {
            if (Array.isArray(address)) {
              for (const row of address) connectIps.push(row.address);
            } else if (typeof address === 'string' && address.length > 0) {
              connectIps.push(address);
            }
            callback(err, address, family);
          });
        };
        return connectLookup;
      },
      undiciFetch: async (_url, init) => {
        expect(init?.redirect).toBe('error');
        expect(init?.dispatcher).toBeDefined();

        const connectedIp = await new Promise<string>((resolve, reject) => {
          connectLookup('cdn.example', { family: 4 }, (err, address) => {
            if (err) reject(err);
            else resolve(String(address));
          });
        });
        expect(connectedIp).toBe('93.184.216.34');

        const connectedAll = await new Promise<LogoDnsAddress[]>(
          (resolve, reject) => {
            connectLookup('cdn.example', { all: true }, (err, address) => {
              if (err) reject(err);
              else resolve(address as LogoDnsAddress[]);
            });
          },
        );
        expect(connectedAll).toEqual([
          { address: '93.184.216.34', family: 4 },
        ]);

        const rebound = await lookup('cdn.example');
        expect(rebound[0]?.address).toBe('169.254.169.254');

        return new Response(TINY_PNG, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }) as never;
      },
    });

    expect(buf?.equals(TINY_PNG)).toBe(true);
    expect(lookup.mock.calls.length).toBe(2);
    expect(connectIps).toContain('93.184.216.34');
    expect(connectIps).not.toContain('169.254.169.254');

    // Defesa em profundidade: pin com forma embutida bloqueada falha.
    const evilPin = createPinnedConnectLookup([
      { address: '0:0:0:0:0:ffff:7f00:1', family: 6 },
    ]);
    let pinErr: Error | null = null;
    evilPin('cdn.example', { all: true }, (err) => {
      pinErr = err;
    });
    expect(pinErr).toBeInstanceOf(Error);
  });

  it('CA-47.20 — credenciais e localhost → null', async () => {
    const fetchImpl = vi.fn();
    expect(
      await safeFetchLogoImage('https://user:pass@cdn.example/logo.png', {
        fetchImpl: fetchImpl as typeof fetch,
        lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      }),
    ).toBeNull();
    expect(
      await safeFetchLogoImage('https://localhost/logo.png', {
        fetchImpl: fetchImpl as typeof fetch,
      }),
    ).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('CA-47.21 — porta não muda a decisão (só o IP)', async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(TINY_PNG, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    });
    const ok = await safeFetchLogoImage('https://cdn.example:8443/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(ok?.equals(TINY_PNG)).toBe(true);

    const blocked = await safeFetchLogoImage('https://cdn.example:8443/logo.png', {
      fetchImpl: fetchImpl as typeof fetch,
      lookup: async () => [{ address: '10.0.0.1', family: 4 }],
    });
    expect(blocked).toBeNull();
  });

  it('N1-R3: conexão usa o IP validado mesmo se o DNS mudar depois', async () => {
    let validationCalls = 0;
    const connectIps: string[] = [];

    const lookup = vi.fn(async (_hostname?: string) => {
      validationCalls += 1;
      if (validationCalls === 1) {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      return [{ address: '169.254.169.254', family: 4 }];
    });

    let connectLookup = createPinnedConnectLookup([
      { address: '93.184.216.34', family: 4 },
    ]);

    const buf = await safeFetchLogoImage('https://cdn.example/logo.png', {
      lookup,
      buildConnectLookup: (addresses) => {
        const pinned = createPinnedConnectLookup(addresses);
        connectLookup = (hostname, options, callback) => {
          pinned(hostname, options, (err, address, family) => {
            if (Array.isArray(address)) {
              for (const row of address) connectIps.push(row.address);
            } else if (typeof address === 'string' && address.length > 0) {
              connectIps.push(address);
            }
            callback(err, address, family);
          });
        };
        return connectLookup;
      },
      undiciFetch: async (_url, init) => {
        expect(init?.redirect).toBe('error');
        expect(init?.dispatcher).toBeDefined();

        const connectedIp = await new Promise<string>((resolve, reject) => {
          connectLookup('cdn.example', { family: 4 }, (err, address) => {
            if (err) reject(err);
            else resolve(String(address));
          });
        });
        expect(connectedIp).toBe('93.184.216.34');

        const connectedAll = await new Promise<LogoDnsAddress[]>(
          (resolve, reject) => {
            connectLookup('cdn.example', { all: true }, (err, address) => {
              if (err) reject(err);
              else resolve(address as LogoDnsAddress[]);
            });
          },
        );
        expect(connectedAll).toEqual([
          { address: '93.184.216.34', family: 4 },
        ]);

        const rebound = await lookup('cdn.example');
        expect(rebound[0]?.address).toBe('169.254.169.254');

        return new Response(TINY_PNG, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }) as never;
      },
    });

    expect(buf?.equals(TINY_PNG)).toBe(true);
    expect(lookup.mock.calls.length).toBe(2);
    expect(connectIps).toContain('93.184.216.34');
    expect(connectIps).not.toContain('169.254.169.254');
  });

  it('createPinnedConnectLookup nunca devolve IP fora do conjunto validado', () => {
    const pinned = createPinnedConnectLookup([
      { address: '93.184.216.34', family: 4 },
    ]);
    let resolved: string | null = null;
    pinned('evil.example', { family: 0 }, (err, address) => {
      expect(err).toBeNull();
      resolved = String(address);
    });
    expect(resolved).toBe('93.184.216.34');
  });

  it('createPinnedConnectLookup respeita options.all (Node 22 autoSelectFamily)', () => {
    const pinned = createPinnedConnectLookup([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);

    let allResult: LogoDnsAddress[] | null = null;
    pinned('cdn.example', { all: true, hints: 32 }, (err, addressOrList) => {
      expect(err).toBeNull();
      expect(Array.isArray(addressOrList)).toBe(true);
      allResult = addressOrList as LogoDnsAddress[];
    });
    expect(allResult).toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);

    let single: string | null = null;
    let family: number | null = null;
    pinned('cdn.example', { family: 4 }, (err, addressOrList, fam) => {
      expect(err).toBeNull();
      expect(typeof addressOrList).toBe('string');
      single = addressOrList as string;
      family = fam ?? null;
    });
    expect(single).toBe('93.184.216.34');
    expect(family).toBe(4);
  });

  it('CA-47.22 — HTTPS com createPinnedConnectLookup real confere Host e SNI', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'logo-pin-'));
    const keyPath = join(dir, 'key.pem');
    const certPath = join(dir, 'cert.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '1',
        '-nodes',
        '-subj',
        '/CN=logo.test',
      ],
      { stdio: 'pipe' },
    );
    const key = readFileSync(keyPath);
    const cert = readFileSync(certPath);

    const received: { host: string | null; servername: string | null } = {
      host: null,
      servername: null,
    };

    const server = createServer(
      {
        key,
        cert,
        SNICallback: (servername, cb) => {
          received.servername = servername;
          cb(null, undefined);
        },
      },
      (req, res) => {
        received.host = typeof req.headers.host === 'string' ? req.headers.host : null;
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': TINY_PNG.length,
        });
        res.end(TINY_PNG);
      },
    );

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (server.address() as AddressInfo).port;
    const expectedHost = `logo.test:${port}`;

    try {
      const connectOpts: Array<{ all?: boolean }> = [];

      // Prova: forma string antiga quebra com autoSelectFamily.
      const brokenAgent = new Agent({
        connect: {
          rejectUnauthorized: false,
          lookup: (_h, options, cb) => {
            connectOpts.push({
              all:
                options && typeof options === 'object' && 'all' in options
                  ? Boolean((options as { all?: boolean }).all)
                  : undefined,
            });
            cb(null, '127.0.0.1', 4);
          },
        },
      });
      await expect(
        undiciFetch(`https://logo.test:${port}/logo.png`, {
          dispatcher: brokenAgent,
          redirect: 'error',
        }),
      ).rejects.toThrow();
      await brokenAgent.close();

      const buf = await safeFetchLogoImage(
        `https://logo.test:${port}/logo.png`,
        {
          lookup: async () => [{ address: '93.184.216.34', family: 4 }],
          // Usa createPinnedConnectLookup real sobre o IP validado; depois
          // redireciona o TCP para o servidor local (harness) sem trocar a
          // semântica all-aware de produção.
          buildConnectLookup: (addresses) => {
            const productionLookup = createPinnedConnectLookup(addresses);
            return (hostname, options, callback) => {
              productionLookup(hostname, options, (err, addressOrList, family) => {
                if (err) {
                  callback(err, '');
                  return;
                }
                // Confirma que o pin de produção devolveu o IP público validado.
                if (Array.isArray(addressOrList)) {
                  expect(addressOrList.some((r) => r.address === '93.184.216.34')).toBe(
                    true,
                  );
                  const all =
                    Boolean(
                      options &&
                        typeof options === 'object' &&
                        'all' in options &&
                        (options as { all?: boolean }).all === true,
                    );
                  if (all) {
                    callback(null, [{ address: '127.0.0.1', family: 4 }]);
                  } else {
                    callback(null, '127.0.0.1', 4);
                  }
                  return;
                }
                expect(addressOrList).toBe('93.184.216.34');
                callback(null, '127.0.0.1', family ?? 4);
              });
            };
          },
          createAgent: (connectLookup) =>
            new Agent({
              connect: {
                lookup: connectLookup as never,
                rejectUnauthorized: false,
              },
            }),
        },
      );

      expect(buf).not.toBeNull();
      expect(buf!.equals(TINY_PNG)).toBe(true);
      expect(connectOpts.some((o) => o.all === true)).toBe(true);
      expect(received.host).toBe(expectedHost);
      expect(received.servername).toBe('logo.test');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
