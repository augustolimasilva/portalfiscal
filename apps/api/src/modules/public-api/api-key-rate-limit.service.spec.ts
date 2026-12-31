import { beforeEach, describe, expect, it } from 'vitest';

import { ApiKeyRateLimitService } from './api-key-rate-limit.service';

describe('ApiKeyRateLimitService', () => {
  let service: ApiKeyRateLimitService;

  beforeEach(() => {
    service = new ApiKeyRateLimitService();
    service.resetForTests();
    process.env.REDIS_URL = '';
  });

  it('permite até o limite e bloqueia a seguinte', async () => {
    const limit = 3;
    for (let i = 0; i < limit; i += 1) {
      const r = await service.consume('key-1', limit);
      expect(r.allowed).toBe(true);
      expect(r.limit).toBe(limit);
      expect(r.resetSeconds).toBeGreaterThan(0);
    }
    const blocked = await service.consume('key-1', limit);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
  });

  it('chaves distintas têm contadores isolados', async () => {
    expect((await service.consume('a', 1)).allowed).toBe(true);
    expect((await service.consume('a', 1)).allowed).toBe(false);
    expect((await service.consume('b', 1)).allowed).toBe(true);
  });
});
