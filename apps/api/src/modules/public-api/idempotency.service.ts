import { createHash } from 'node:crypto';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

export type IdempotencyStored =
  | { state: 'IN_PROGRESS'; bodyHash: string }
  | {
      state: 'DONE';
      bodyHash: string;
      status: number;
      response: unknown;
      headers?: Record<string, string>;
    };

export type IdempotencyBeginResult =
  | { kind: 'proceed' }
  | { kind: 'replay'; stored: Extract<IdempotencyStored, { state: 'DONE' }> }
  | { kind: 'in_progress' }
  | { kind: 'conflict' };

const TTL_DONE_SECONDS = 24 * 60 * 60;
const TTL_IN_PROGRESS_SECONDS = 5 * 60;

/**
 * Idempotência Redis: escopo (apiKeyId, method, route, Idempotency-Key).
 * Arquitetura 7.5 / CA-67.12–67.21.
 */
@Injectable()
export class IdempotencyService implements OnModuleDestroy {
  private readonly logger = new Logger(IdempotencyService.name);
  private redis: Redis | null = null;
  private unavailable = false;
  private readonly memory = new Map<
    string,
    { value: IdempotencyStored; expiresAtMs: number }
  >();

  onModuleDestroy(): void {
    if (this.redis) {
      void this.redis.quit().catch(() => undefined);
      this.redis = null;
    }
  }

  buildRedisKey(input: {
    apiKeyId: string;
    method: string;
    route: string;
    idempotencyKey: string;
  }): string {
    const keyHash = createHash('sha256')
      .update(input.idempotencyKey, 'utf8')
      .digest('hex');
    return `idem:v1:${input.apiKeyId}:${input.method.toUpperCase()}:${input.route}:${keyHash}`;
  }

  hashBody(raw: Buffer | string): string {
    return createHash('sha256').update(raw).digest('hex');
  }

  async begin(input: {
    redisKey: string;
    bodyHash: string;
  }): Promise<IdempotencyBeginResult> {
    const existing = await this.get(input.redisKey);
    if (existing) {
      if (existing.bodyHash !== input.bodyHash) {
        return { kind: 'conflict' };
      }
      if (existing.state === 'IN_PROGRESS') {
        return { kind: 'in_progress' };
      }
      return { kind: 'replay', stored: existing };
    }

    const reserved: IdempotencyStored = {
      state: 'IN_PROGRESS',
      bodyHash: input.bodyHash,
    };
    const created = await this.setNx(
      input.redisKey,
      reserved,
      TTL_IN_PROGRESS_SECONDS,
    );
    if (!created) {
      // Corrida: relê
      const raced = await this.get(input.redisKey);
      if (!raced) {
        return { kind: 'proceed' };
      }
      if (raced.bodyHash !== input.bodyHash) {
        return { kind: 'conflict' };
      }
      if (raced.state === 'IN_PROGRESS') {
        return { kind: 'in_progress' };
      }
      return { kind: 'replay', stored: raced };
    }
    return { kind: 'proceed' };
  }

  async complete(input: {
    redisKey: string;
    bodyHash: string;
    status: number;
    response: unknown;
    headers?: Record<string, string>;
  }): Promise<void> {
    // 5xx não ficam guardados (CA-67.20).
    if (input.status >= 500) {
      await this.del(input.redisKey);
      return;
    }
    const stored: IdempotencyStored = {
      state: 'DONE',
      bodyHash: input.bodyHash,
      status: input.status,
      response: input.response,
      headers: input.headers,
    };
    await this.set(input.redisKey, stored, TTL_DONE_SECONDS);
  }

  async abandon(redisKey: string): Promise<void> {
    await this.del(redisKey);
  }

  /** Só para testes (relógio / limpeza). */
  resetForTests(): void {
    this.memory.clear();
    this.unavailable = false;
  }

  /** Só para testes de expiração. */
  async expireKeyForTests(redisKey: string): Promise<void> {
    await this.del(redisKey);
  }

  private async get(key: string): Promise<IdempotencyStored | null> {
    const redis = this.getRedis();
    if (redis) {
      try {
        const raw = await redis.get(key);
        if (!raw) return null;
        return JSON.parse(raw) as IdempotencyStored;
      } catch (error) {
        this.logger.warn(
          { err: error instanceof Error ? error.message : String(error) },
          'Redis idempotency get falhou',
        );
        this.markUnavailable();
      }
    }
    const mem = this.memory.get(key);
    if (!mem) return null;
    if (Date.now() >= mem.expiresAtMs) {
      this.memory.delete(key);
      return null;
    }
    return mem.value;
  }

  private async set(
    key: string,
    value: IdempotencyStored,
    ttlSeconds: number,
  ): Promise<void> {
    const redis = this.getRedis();
    if (redis) {
      try {
        await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
        return;
      } catch (error) {
        this.logger.warn(
          { err: error instanceof Error ? error.message : String(error) },
          'Redis idempotency set falhou',
        );
        this.markUnavailable();
      }
    }
    this.memory.set(key, {
      value,
      expiresAtMs: Date.now() + ttlSeconds * 1000,
    });
  }

  private async setNx(
    key: string,
    value: IdempotencyStored,
    ttlSeconds: number,
  ): Promise<boolean> {
    const redis = this.getRedis();
    if (redis) {
      try {
        const result = await redis.set(
          key,
          JSON.stringify(value),
          'EX',
          ttlSeconds,
          'NX',
        );
        return result === 'OK';
      } catch (error) {
        this.logger.warn(
          { err: error instanceof Error ? error.message : String(error) },
          'Redis idempotency setNx falhou',
        );
        this.markUnavailable();
      }
    }
    const existing = this.memory.get(key);
    if (existing && Date.now() < existing.expiresAtMs) {
      return false;
    }
    this.memory.set(key, {
      value,
      expiresAtMs: Date.now() + ttlSeconds * 1000,
    });
    return true;
  }

  private async del(key: string): Promise<void> {
    const redis = this.getRedis();
    if (redis) {
      try {
        await redis.del(key);
        return;
      } catch {
        this.markUnavailable();
      }
    }
    this.memory.delete(key);
  }

  private getRedis(): Redis | null {
    if (this.unavailable) return null;
    if (this.redis) return this.redis;
    const url = process.env.REDIS_URL;
    if (!url) return null;
    try {
      this.redis = new Redis(url, {
        maxRetriesPerRequest: 1,
        enableReadyCheck: true,
        lazyConnect: false,
      });
      this.redis.on('error', () => {
        this.markUnavailable();
      });
      return this.redis;
    } catch {
      this.markUnavailable();
      return null;
    }
  }

  private markUnavailable(): void {
    this.unavailable = true;
    if (this.redis) {
      void this.redis.quit().catch(() => undefined);
      this.redis = null;
    }
  }
}

/** ASCII visível: 0x21–0x7E, 1..255 chars (CA-67.13). */
export function validateIdempotencyKeyFormat(
  value: string | undefined,
): 'missing' | 'invalid' | 'ok' {
  // Ausente → IDEMPOTENCY_KEY_REQUIRED (CA-67.12).
  // Presente porém vazio/inválido → VALIDATION_FAILED (CA-67.13).
  if (value == null) return 'missing';
  if (value.length < 1 || value.length > 255) return 'invalid';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x21 || code > 0x7e) return 'invalid';
  }
  return 'ok';
}
