import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Segundos até a janela reiniciar. */
  resetSeconds: number;
};

/**
 * Rate limit por api_key_id: janela fixa de 60s no Redis (arquitetura 7.1).
 */
@Injectable()
export class ApiKeyRateLimitService implements OnModuleDestroy {
  private readonly logger = new Logger(ApiKeyRateLimitService.name);
  private redis: Redis | null = null;
  private unavailable = false;

  /** Contadores em memória para testes / fallback. */
  private readonly memory = new Map<
    string,
    { count: number; windowStartMs: number }
  >();

  onModuleDestroy(): void {
    if (this.redis) {
      void this.redis.quit().catch(() => undefined);
      this.redis = null;
    }
  }

  async consume(apiKeyId: string, limit: number): Promise<RateLimitResult> {
    const redis = this.getRedis();
    if (redis) {
      try {
        return await this.consumeRedis(redis, apiKeyId, limit);
      } catch (error) {
        this.logger.warn(
          {
            err: error instanceof Error ? error.message : String(error),
          },
          'Redis rate limit indisponível; usando fallback em memória',
        );
        this.markUnavailable();
      }
    }
    return this.consumeMemory(apiKeyId, limit);
  }

  /** Só para testes unitários. */
  resetForTests(): void {
    this.memory.clear();
    this.unavailable = false;
  }

  private async consumeRedis(
    redis: Redis,
    apiKeyId: string,
    limit: number,
  ): Promise<RateLimitResult> {
    const key = `rl:v1:${apiKeyId}`;
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, 60);
    }
    const ttl = await redis.ttl(key);
    const resetSeconds = ttl > 0 ? ttl : 60;
    const remaining = Math.max(0, limit - count);
    return {
      allowed: count <= limit,
      limit,
      remaining: count <= limit ? remaining : 0,
      resetSeconds,
    };
  }

  private consumeMemory(apiKeyId: string, limit: number): RateLimitResult {
    const now = Date.now();
    const windowMs = 60_000;
    const existing = this.memory.get(apiKeyId);
    if (!existing || now - existing.windowStartMs >= windowMs) {
      this.memory.set(apiKeyId, { count: 1, windowStartMs: now });
      return {
        allowed: true,
        limit,
        remaining: Math.max(0, limit - 1),
        resetSeconds: 60,
      };
    }
    existing.count += 1;
    const elapsed = now - existing.windowStartMs;
    const resetSeconds = Math.max(1, Math.ceil((windowMs - elapsed) / 1000));
    const allowed = existing.count <= limit;
    return {
      allowed,
      limit,
      remaining: allowed ? Math.max(0, limit - existing.count) : 0,
      resetSeconds,
    };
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
