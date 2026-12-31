import { HttpStatus } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiException } from '../../common/errors/api.exception';
import {
  ASAAS_REQUEST_TIMEOUT_MS,
  asaasSafeErrorPath,
  HttpAsaasBillingAdapter,
  isAsaasFetchTimeout,
} from './asaas-billing.adapter';

describe('HttpAsaasBillingAdapter — timeout', () => {
  const prevKey = process.env.ASAAS_API_KEY;
  const prevUrl = process.env.ASAAS_API_URL;

  beforeEach(() => {
    process.env.ASAAS_API_KEY = 'test-key';
    process.env.ASAAS_API_URL = 'https://asaas.test/api/v3';
  });

  afterEach(() => {
    if (prevKey === undefined) delete process.env.ASAAS_API_KEY;
    else process.env.ASAAS_API_KEY = prevKey;
    if (prevUrl === undefined) delete process.env.ASAAS_API_URL;
    else process.env.ASAAS_API_URL = prevUrl;
  });

  it('isAsaasFetchTimeout reconhece TimeoutError e AbortError', () => {
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    const abort = new Error('The operation was aborted');
    abort.name = 'AbortError';
    expect(isAsaasFetchTimeout(timeout)).toBe(true);
    expect(isAsaasFetchTimeout(abort)).toBe(true);
    expect(isAsaasFetchTimeout(new Error('network'))).toBe(false);
  });

  it('asaasSafeErrorPath remove querystring (CNPJ)', () => {
    expect(
      asaasSafeErrorPath('/customers?cpfCnpj=12345678901234&limit=1'),
    ).toBe('/customers');
    expect(asaasSafeErrorPath('/subscriptions/sub_1')).toBe(
      '/subscriptions/sub_1',
    );
  });

  it('mapeia timeout do fetch para envelope ASAAS_TIMEOUT (504)', async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      // Propaga o abort do AbortSignal.timeout (mesmo caminho do adapter).
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error('signal ausente'));
          return;
        }
        if (signal.aborted) {
          const err = new Error('aborted');
          err.name = 'TimeoutError';
          reject(err);
          return;
        }
        signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'TimeoutError';
          reject(err);
        });
      });
    });

    const adapter = new HttpAsaasBillingAdapter(
      fetchImpl as unknown as typeof fetch,
    );

    // Força timeout imediato via spy no AbortSignal.timeout.
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeoutSpy = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms: number) => {
        expect(ms).toBe(ASAAS_REQUEST_TIMEOUT_MS);
        return realTimeout(1);
      });

    try {
      let caught: unknown;
      try {
        await adapter.listInvoices('cus_test');
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ApiException);
      const ex = caught as ApiException;
      expect(ex.code).toBe('ASAAS_TIMEOUT');
      expect(ex.getStatus()).toBe(HttpStatus.GATEWAY_TIMEOUT);
      const body = ex.getResponse() as {
        message: string;
        details?: { path?: string };
      };
      expect(body.message).toContain('Timeout ao consultar o Asaas');
      expect(body.details?.path).toBe('/payments');
      expect(body.details?.path).not.toContain('?');

      expect(fetchImpl).toHaveBeenCalledOnce();
      const callInit = fetchImpl.mock.calls[0]?.[1] as RequestInit | undefined;
      expect(callInit?.signal).toBeDefined();
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it('mapeia falha de rede para ASAAS_UNAVAILABLE (502)', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const adapter = new HttpAsaasBillingAdapter(
      fetchImpl as unknown as typeof fetch,
    );

    let caught: unknown;
    try {
      await adapter.listInvoices('cus_test');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ApiException);
    const ex = caught as ApiException;
    expect(ex.code).toBe('ASAAS_UNAVAILABLE');
    expect(ex.getStatus()).toBe(HttpStatus.BAD_GATEWAY);
  });

  it('preenche nfseUrl só com invoice AUTHORIZED casada pelo payment', async () => {
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const href = String(url);
      if (href.includes('/payments?')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'pay_1',
                status: 'RECEIVED',
                value: 99,
                dueDate: '2026-12-10',
                invoiceUrl: 'https://asaas.test/i/1',
              },
              {
                id: 'pay_2',
                status: 'PENDING',
                value: 50,
                dueDate: '2026-12-20',
                invoiceUrl: 'https://asaas.test/i/2',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (href.includes('/invoices?')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                payment: 'pay_1',
                status: 'AUTHORIZED',
                pdfUrl: 'https://asaas.test/nfse/pay_1.pdf',
              },
              {
                payment: 'pay_2',
                status: 'PENDING',
                pdfUrl: 'https://asaas.test/nfse/pay_2.pdf',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const adapter = new HttpAsaasBillingAdapter(
      fetchImpl as unknown as typeof fetch,
    );
    const invoices = await adapter.listInvoices('cus_test');
    expect(invoices).toEqual([
      expect.objectContaining({
        id: 'pay_1',
        nfseUrl: 'https://asaas.test/nfse/pay_1.pdf',
      }),
      expect.objectContaining({
        id: 'pay_2',
        nfseUrl: null,
      }),
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('mantém nfseUrl nulo se a consulta de invoices falhar', async () => {
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const href = String(url);
      if (href.includes('/payments?')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'pay_1',
                status: 'RECEIVED',
                value: 10,
                dueDate: '2026-12-01',
                invoiceUrl: 'https://asaas.test/i/1',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error('invoices down');
    });

    const adapter = new HttpAsaasBillingAdapter(
      fetchImpl as unknown as typeof fetch,
    );
    const invoices = await adapter.listInvoices('cus_test');
    expect(invoices).toEqual([
      expect.objectContaining({ id: 'pay_1', nfseUrl: null }),
    ]);
  });
});
