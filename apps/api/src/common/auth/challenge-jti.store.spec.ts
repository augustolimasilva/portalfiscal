import { afterEach, describe, expect, it } from 'vitest';

import { ChallengeJtiStore } from './challenge-jti.store';

describe('ChallengeJtiStore', () => {
  const previousRedis = process.env.REDIS_URL;
  let store: ChallengeJtiStore;

  afterEach(async () => {
    process.env.REDIS_URL = previousRedis;
    await store?.onModuleDestroy();
  });

  it('não trava o fallback após erro transitório de Redis', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:1';
    store = new ChallengeJtiStore();
    const first = await store.consume('jti-a');
    expect(first).toBe(true);
    const replay = await store.consume('jti-a');
    expect(replay).toBe(false);

    process.env.REDIS_URL = previousRedis ?? 'redis://127.0.0.1:6379';
    const recovered = new ChallengeJtiStore();
    const ok = await recovered.consume(`jti-recover-${Date.now()}`);
    expect(ok).toBe(true);
    await recovered.onModuleDestroy();
  });
});
