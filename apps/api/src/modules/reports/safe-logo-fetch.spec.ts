import { describe, expect, it, vi } from 'vitest';

import {
  LOGO_MAX_BYTES,
  createPinnedConnectLookup,
  isBlockedIp,
  safeFetchLogoImage,
  stripIpv6Brackets,
} from './safe-logo-fetch';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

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

  it('N1-R3: conexão usa o IP validado mesmo se o DNS mudar depois', async () => {
    let validationCalls = 0;
    const connectIps: string[] = [];

    const lookup = vi.fn(async (_hostname?: string) => {
      validationCalls += 1;
      // 1ª resolução (validação): IP público. Qualquer nova consulta → metadata.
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
            if (typeof address === 'string' && address.length > 0) {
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

        // Simula o undici chamando connect.lookup na conexão TCP/TLS.
        const connectedIp = await new Promise<string>((resolve, reject) => {
          connectLookup('cdn.example', { family: 4 }, (err, address) => {
            if (err) reject(err);
            else resolve(String(address));
          });
        });
        expect(connectedIp).toBe('93.184.216.34');

        // Se a conexão reconsultasse o resolvedor injetado, pegaria o metadata IP.
        const rebound = await lookup('cdn.example');
        expect(rebound[0]?.address).toBe('169.254.169.254');

        return new Response(TINY_PNG, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }) as never;
      },
    });

    expect(buf?.equals(TINY_PNG)).toBe(true);
    // Validação DNS uma vez + a chamada explícita no teste para provar rebinding.
    expect(lookup.mock.calls.length).toBe(2);
    expect(connectIps).toEqual(['93.184.216.34']);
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
});
