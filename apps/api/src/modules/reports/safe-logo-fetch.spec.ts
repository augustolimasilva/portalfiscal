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

        // Forma clássica (family definido).
        const connectedIp = await new Promise<string>((resolve, reject) => {
          connectLookup('cdn.example', { family: 4 }, (err, address) => {
            if (err) reject(err);
            else resolve(String(address));
          });
        });
        expect(connectedIp).toBe('93.184.216.34');

        // Forma Node 22 autoSelectFamily (`all: true`) → array.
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

  it('produção: conexão HTTPS real via undici.Agent + lookup pinado (options.all)', async () => {
    // Servidor local: o pin usa 127.0.0.1 só no connect (validação SSRF vê IP público).
    // Exercita o Agent de produção com autoSelectFamily/`all:true` do Node 22.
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

    const connectOpts: Array<{ all?: boolean }> = [];
    const server = createServer({ key, cert }, (_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': TINY_PNG.length,
      });
      res.end(TINY_PNG);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const port = (server.address() as AddressInfo).port;

    try {
      // Prova direta: string form falha; array form (como createPinnedConnectLookup) funciona.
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
            // Forma antiga — quebra com autoSelectFamily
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
          // Validação SSRF: IP público. Connect: pinado em 127.0.0.1 via lookup all-aware.
          lookup: async () => [{ address: '93.184.216.34', family: 4 }],
          buildConnectLookup: () => {
            // createPinnedConnectLookup recusa 127.0.0.1 (correto).
            // Aqui usamos a mesma semântica all-aware, pinando o IP do servidor de teste.
            return (_hostname, options, callback) => {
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
