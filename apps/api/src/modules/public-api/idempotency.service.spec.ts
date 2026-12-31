import { beforeEach, describe, expect, it } from 'vitest';

import {
  IdempotencyService,
  validateIdempotencyKeyFormat,
} from './idempotency.service';

describe('IdempotencyService', () => {
  let service: IdempotencyService;

  beforeEach(() => {
    service = new IdempotencyService();
    service.resetForTests();
    // Força fallback em memória.
    process.env.REDIS_URL = '';
  });

  it('validateIdempotencyKeyFormat — missing / invalid / ok', () => {
    expect(validateIdempotencyKeyFormat(undefined)).toBe('missing');
    // Presente porém vazio → VALIDATION_FAILED (CA-67.13), não IDEMPOTENCY_KEY_REQUIRED.
    expect(validateIdempotencyKeyFormat('')).toBe('invalid');
    expect(validateIdempotencyKeyFormat('a'.repeat(256))).toBe('invalid');
    expect(validateIdempotencyKeyFormat('bad key')).toBe('invalid'); // espaço
    expect(validateIdempotencyKeyFormat('ok-key_1')).toBe('ok');
  });

  it('begin + complete → replay com mesmo bodyHash', async () => {
    const key = service.buildRedisKey({
      apiKeyId: 'k1',
      method: 'POST',
      route: '/v1/audits/batches',
      idempotencyKey: 'abc',
    });
    const bodyHash = service.hashBody('{"a":1}');

    const first = await service.begin({ redisKey: key, bodyHash });
    expect(first.kind).toBe('proceed');

    const parallel = await service.begin({ redisKey: key, bodyHash });
    expect(parallel.kind).toBe('in_progress');

    await service.complete({
      redisKey: key,
      bodyHash,
      status: 202,
      response: { batchId: 'b1' },
    });

    const replay = await service.begin({ redisKey: key, bodyHash });
    expect(replay.kind).toBe('replay');
    if (replay.kind === 'replay') {
      expect(replay.stored.status).toBe(202);
      expect(replay.stored.response).toEqual({ batchId: 'b1' });
    }
  });

  it('corpo diferente → conflict', async () => {
    const key = service.buildRedisKey({
      apiKeyId: 'k1',
      method: 'POST',
      route: '/v1/classify/cclasstrib',
      idempotencyKey: 'same',
    });
    await service.begin({
      redisKey: key,
      bodyHash: service.hashBody('a'),
    });
    await service.complete({
      redisKey: key,
      bodyHash: service.hashBody('a'),
      status: 200,
      response: { ok: true },
    });

    const conflict = await service.begin({
      redisKey: key,
      bodyHash: service.hashBody('b'),
    });
    expect(conflict.kind).toBe('conflict');
  });

  it('5xx abandona reserva — nova tentativa procede', async () => {
    const key = service.buildRedisKey({
      apiKeyId: 'k1',
      method: 'POST',
      route: '/v1/audits/xml',
      idempotencyKey: 'retry',
    });
    const bodyHash = service.hashBody('xml');
    await service.begin({ redisKey: key, bodyHash });
    await service.complete({
      redisKey: key,
      bodyHash,
      status: 504,
      response: { error: true },
    });

    const again = await service.begin({ redisKey: key, bodyHash });
    expect(again.kind).toBe('proceed');
  });

  it('escopo por apiKeyId e rota — chaves isoladas', async () => {
    const a = service.buildRedisKey({
      apiKeyId: 'key-a',
      method: 'POST',
      route: '/v1/audits/batches',
      idempotencyKey: 'shared',
    });
    const b = service.buildRedisKey({
      apiKeyId: 'key-b',
      method: 'POST',
      route: '/v1/audits/batches',
      idempotencyKey: 'shared',
    });
    const otherRoute = service.buildRedisKey({
      apiKeyId: 'key-a',
      method: 'POST',
      route: '/v1/audits/xml',
      idempotencyKey: 'shared',
    });
    expect(a).not.toBe(b);
    expect(a).not.toBe(otherRoute);

    const bodyHash = service.hashBody('x');
    expect((await service.begin({ redisKey: a, bodyHash })).kind).toBe(
      'proceed',
    );
    expect((await service.begin({ redisKey: b, bodyHash })).kind).toBe(
      'proceed',
    );
    expect((await service.begin({ redisKey: otherRoute, bodyHash })).kind).toBe(
      'proceed',
    );
  });

  it('expiração (simula TTL) trata como nova', async () => {
    const key = service.buildRedisKey({
      apiKeyId: 'k1',
      method: 'POST',
      route: '/v1/audits/xml',
      idempotencyKey: 'old',
    });
    const bodyHash = service.hashBody('xml');
    await service.begin({ redisKey: key, bodyHash });
    await service.complete({
      redisKey: key,
      bodyHash,
      status: 200,
      response: { ok: 1 },
    });
    await service.expireKeyForTests(key);
    const again = await service.begin({ redisKey: key, bodyHash });
    expect(again.kind).toBe('proceed');
  });
});
