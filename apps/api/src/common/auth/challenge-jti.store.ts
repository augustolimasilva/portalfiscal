import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

const DEFAULT_TTL_SECONDS = 10 * 60; // alinhado ao CHALLENGE_TTL ('10m')
const KEY_PREFIX = 'auth:challenge-jti:';
const REDIS_RETRY_COOLDOWN_MS = 5_000;

/**
 * Consumo único de jti de challenge 2FA (anti-replay).
 * Preferência: Redis SET NX EX. Fallback in-memory para testes/offline.
 * Erros transitórios de Redis entram em cooldown e voltam a tentar.
 */
@Injectable()
export class ChallengeJtiStore implements OnModuleDestroy {
  private readonly memory = new Map<string, number>();
  private redis: Redis | null = null;
  private redisUnavailableUntil = 0;

  private getRedis(): Redis | null {
    if (Date.now() < this.redisUnavailableUntil) {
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
        connectTimeout: 1_000,
        retryStrategy: () => null,
      });
      this.redis.on('error', () => {
        /* evita unhandled; consume() trata a falha */
      });
      return this.redis;
    } catch {
      this.markRedisUnavailable();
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
        if (result !== 'OK') {
          return false;
        }
        this.memory.set(jti, Date.now() + ttlSeconds * 1000);
        return true;
      } catch {
        this.markRedisUnavailable();
        // cai no fallback memory desta tentativa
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

  private markRedisUnavailable(): void {
    this.redisUnavailableUntil = Date.now() + REDIS_RETRY_COOLDOWN_MS;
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
