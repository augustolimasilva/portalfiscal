import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

const DEFAULT_TTL_SECONDS = 10 * 60; // alinhado ao CHALLENGE_TTL ('10m')
const KEY_PREFIX = 'auth:challenge-jti:';

/**
 * Consumo único de jti de challenge 2FA (anti-replay).
 * Preferência: Redis SET NX EX. Fallback in-memory para testes/offline.
 */
@Injectable()
export class ChallengeJtiStore implements OnModuleDestroy {
  private readonly memory = new Map<string, number>();
  private redis: Redis | null = null;
  private redisFailed = false;

  private getRedis(): Redis | null {
    if (this.redisFailed) {
      return null;
    }
    if (this.redis) {
      return this.redis;
    }
    const url = process.env.REDIS_URL;
    if (!url) {
      return null;
    }
    try {
      this.redis = new Redis(url, {
        maxRetriesPerRequest: 1,
        enableReadyCheck: false,
        lazyConnect: true,
      });
      this.redis.on('error', () => {
        /* evita unhandled; fallback memory */
      });
      return this.redis;
    } catch {
      this.redisFailed = true;
      return null;
    }
  }

  /**
   * Tenta consumir o jti. Retorna true na primeira vez; false se já usado.
   */
  async consume(jti: string, ttlSeconds = DEFAULT_TTL_SECONDS): Promise<boolean> {
    if (!jti) {
      return false;
    }

    const redis = this.getRedis();
    if (redis) {
      try {
        if (redis.status !== 'ready') {
          await redis.connect();
        }
        const result = await redis.set(
          `${KEY_PREFIX}${jti}`,
          '1',
          'EX',
          ttlSeconds,
          'NX',
        );
        return result === 'OK';
      } catch {
        this.redisFailed = true;
        // cai no fallback memory
      }
    }

    this.purgeExpiredMemory();
    const expiresAt = this.memory.get(jti);
    if (expiresAt !== undefined && expiresAt > Date.now()) {
      return false;
    }
    this.memory.set(jti, Date.now() + ttlSeconds * 1000);
    return true;
  }

  private purgeExpiredMemory(): void {
    const now = Date.now();
    for (const [key, expiresAt] of this.memory) {
      if (expiresAt <= now) {
        this.memory.delete(key);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.redis) {
      try {
        await this.redis.quit();
      } catch {
        this.redis.disconnect();
      }
      this.redis = null;
    }
  }
}
