import { afterEach, describe, expect, it } from 'vitest';

import {
  HttpAsaasBillingAdapter,
  MockAsaasBillingAdapter,
} from './asaas-billing.adapter';
import { createAsaasAdapter } from './billing.module';

describe('createAsaasAdapter (O4)', () => {
  const prev = {
    ASAAS_MODE: process.env.ASAAS_MODE,
    ASAAS_API_KEY: process.env.ASAAS_API_KEY,
    NODE_ENV: process.env.NODE_ENV,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('usa mock em ASAAS_MODE=mock mesmo sem API key', () => {
    process.env.ASAAS_MODE = 'mock';
    delete process.env.ASAAS_API_KEY;
    expect(createAsaasAdapter()).toBeInstanceOf(MockAsaasBillingAdapter);
  });

  it('falha sem ASAAS_API_KEY fora de mock/test (sem fallback silencioso)', () => {
    process.env.ASAAS_MODE = 'live';
    process.env.NODE_ENV = 'production';
    delete process.env.ASAAS_API_KEY;
    expect(() => createAsaasAdapter()).toThrow(/ASAAS_API_KEY/);
  });

  it('usa HTTP quando há API key em modo live', () => {
    process.env.ASAAS_MODE = 'live';
    process.env.ASAAS_API_KEY = 'asaas_test_key';
    expect(createAsaasAdapter()).toBeInstanceOf(HttpAsaasBillingAdapter);
  });
});
