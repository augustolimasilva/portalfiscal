import { afterEach, describe, expect, it } from 'vitest';

import {
  HttpAsaasBillingAdapter,
  MockAsaasBillingAdapter,
} from './asaas-billing.adapter';
import {
  assertAsaasMockAllowedInEnv,
  createAsaasAdapter,
  resolveAsaasMode,
} from './billing.module';

describe('createAsaasAdapter (B2 / O4)', () => {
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

  it('development sem chave sobe com mock (boot local)', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.ASAAS_MODE;
    delete process.env.ASAAS_API_KEY;
    expect(createAsaasAdapter()).toBeInstanceOf(MockAsaasBillingAdapter);
    expect(resolveAsaasMode(process.env)).toBe('mock');
  });

  it('test sem chave sobe com mock', () => {
    process.env.NODE_ENV = 'test';
    delete process.env.ASAAS_MODE;
    delete process.env.ASAAS_API_KEY;
    expect(createAsaasAdapter()).toBeInstanceOf(MockAsaasBillingAdapter);
  });

  it('ASAAS_MODE=mock em non-prod usa mock mesmo sem API key', () => {
    process.env.NODE_ENV = 'development';
    process.env.ASAAS_MODE = 'mock';
    delete process.env.ASAAS_API_KEY;
    expect(createAsaasAdapter()).toBeInstanceOf(MockAsaasBillingAdapter);
  });

  it('production sem ASAAS_API_KEY falha o boot', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.ASAAS_MODE;
    delete process.env.ASAAS_API_KEY;
    expect(() => createAsaasAdapter()).toThrow(/ASAAS_API_KEY/);
  });

  it('production + ASAAS_MODE=mock é bloqueado', () => {
    process.env.NODE_ENV = 'production';
    process.env.ASAAS_MODE = 'mock';
    process.env.ASAAS_API_KEY = 'should-not-matter';
    expect(() => createAsaasAdapter()).toThrow(/ASAAS_MODE=mock/);
    expect(() =>
      assertAsaasMockAllowedInEnv('mock', 'production'),
    ).toThrow(/ASAAS_MODE=mock/);
  });

  it('live sem chave falha mesmo em development', () => {
    process.env.NODE_ENV = 'development';
    process.env.ASAAS_MODE = 'live';
    delete process.env.ASAAS_API_KEY;
    expect(() => createAsaasAdapter()).toThrow(/ASAAS_API_KEY/);
  });

  it('usa HTTP quando há API key em modo live', () => {
    process.env.ASAAS_MODE = 'live';
    process.env.ASAAS_API_KEY = 'asaas_test_key';
    expect(createAsaasAdapter()).toBeInstanceOf(HttpAsaasBillingAdapter);
  });
});
