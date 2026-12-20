import { afterEach, describe, expect, it } from 'vitest';

import { AiCircuitBreaker } from './circuit-breaker';

describe('AiCircuitBreaker', () => {
  const previousRedis = process.env.REDIS_URL;
  let breaker: AiCircuitBreaker;

  afterEach(async () => {
    process.env.REDIS_URL = previousRedis;
    await breaker?.onModuleDestroy();
  });

  it('abre após 5 falhas em 60s e permanece aberto por 120s', async () => {
    delete process.env.REDIS_URL;
    breaker = new AiCircuitBreaker();
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i += 1) {
      await breaker.recordFailure('openai', t0 + i * 1000);
    }
    const openedAt = t0 + 4_000;
    expect(await breaker.isOpen('openai', openedAt + 1_000)).toBe(true);
    expect(await breaker.isOpen('openai', openedAt + 119_000)).toBe(true);
    expect(await breaker.isOpen('openai', openedAt + 120_000)).toBe(false);
  });
});
