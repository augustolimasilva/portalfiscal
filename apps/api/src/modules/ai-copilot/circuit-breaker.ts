import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';

import type { AiProviderName } from './ai.types';

const FAILURE_THRESHOLD = 5;
const FAILURE_WINDOW_MS = 60_000;
const OPEN_MS = 120_000;
const REDIS_RETRY_COOLDOWN_MS = 5_000;
const KEY_PREFIX = 'ai:cb:';

type BreakerState = {
  failures: number;
  windowStart: number;
  openedAt: number | null;
};

/**
 * Circuit breaker por provedor.
 * 5 falhas consecutivas em 60s abrem o circuito por 120s (`ai:cb:{provider}`).
 */
@Injectable()
export class AiCircuitBreaker implements OnModuleDestroy {
  private readonly memory = new Map<string, BreakerState>();
  private redis: Redis | null = null;
  private redisUnavailableUntil = 0;

  async isOpen(provider: AiProviderName, now = Date.now()): Promise<boolean> {
    const state = await this.read(provider);
    if (!state?.openedAt) {
      return false;
    }
    if (now - state.openedAt >= OPEN_MS) {
      await this.write(provider, {
        failures: 0,
        windowStart: now,
        openedAt: null,
      });
      return false;
    }
    return true;
  }

  async recordSuccess(provider: AiProviderName, now = Date.now()): Promise<void> {
    await this.write(provider, {
      failures: 0,
      windowStart: now,
      openedAt: null,
    });
  }

  async recordFailure(provider: AiProviderName, now = Date.now()): Promise<void> {
    const current = (await this.read(provider)) ?? {
      failures: 0,
      windowStart: now,
      openedAt: null,
    };

    const windowExpired = now - current.windowStart > FAILURE_WINDOW_MS;
    const failures = windowExpired ? 1 : current.failures + 1;
    const windowStart = windowExpired ? now : current.windowStart;
    const openedAt = failures >= FAILURE_THRESHOLD ? now : current.openedAt;

    await this.write(provider, { failures, windowStart, openedAt });
  }

  /** Exposto para testes. */
  async snapshot(provider: AiProviderName): Promise<BreakerState | null> {
    return this.read(provider);
  }

  private async read(provider: AiProviderName): Promise<BreakerState | null> {
    const redis = this.getRedis();
    if (redis) {
      try {
        if (redis.status !== 'ready') {
          await redis.connect();
        }
        const raw = await redis.get(`${KEY_PREFIX}${provider}`);
        if (!raw) {
          return this.memory.get(provider) ?? null;
        }
        const parsed = JSON.parse(raw) as BreakerState;
        this.memory.set(provider, parsed);
        return parsed;
      } catch {
        this.markRedisUnavailable();
      }
    }
    return this.memory.get(provider) ?? null;
  }

  private async write(provider: AiProviderName, state: BreakerState): Promise<void> {
    this.memory.set(provider, state);
    const redis = this.getRedis();
    if (!redis) {
      return;
    }
    try {
      if (redis.status !== 'ready') {
        await redis.connect();
      }
      await redis.set(
        `${KEY_PREFIX}${provider}`,
        JSON.stringify(state),
        'PX',
        OPEN_MS + FAILURE_WINDOW_MS,
      );
    } catch {
      this.markRedisUnavailable();
    }
  }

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
        /* falhas são tratadas no fallback em memória */
      });
      return this.redis;
    } catch {
      this.markRedisUnavailable();
      return null;
    }
  }

  private markRedisUnavailable(): void {
    this.redisUnavailableUntil = Date.now() + REDIS_RETRY_COOLDOWN_MS;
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

export const AI_CIRCUIT_BREAKER_LIMITS = {
  FAILURE_THRESHOLD,
  FAILURE_WINDOW_MS,
  OPEN_MS,
} as const;
