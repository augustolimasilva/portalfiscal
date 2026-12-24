import { describe, expect, it, vi } from 'vitest';

import {
  LOGO_MAX_BYTES,
  isBlockedIp,
  safeFetchLogoImage,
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
});
