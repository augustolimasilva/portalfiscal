import { Injectable, OnModuleDestroy } from '@nestjs/common';
import type { BatchProgressEvent } from '@saas-fiscal/shared';
import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

function channel(batchId: string): string {
  return `batch:progress:${batchId}`;
}

/**
 * Pub/Sub de progresso de lote (Redis) + EventEmitter local para o mesmo processo.
 * Publica no Redis quando disponível; o listener Redis reemite localmente
 * para evitar duplicata. Fallback: emit local se Redis estiver offline.
 */
@Injectable()
export class BatchProgressService implements OnModuleDestroy {
  private readonly local = new EventEmitter();
  private publisher: Redis | null = null;
  private subscriber: Redis | null = null;
  private redisReady = false;

  constructor() {
    this.local.setMaxListeners(100);
    const url = process.env.REDIS_URL;
    if (!url) return;
    try {
      this.publisher = new Redis(url, {
        maxRetriesPerRequest: null,
        lazyConnect: true,
      });
      this.subscriber = new Redis(url, {
        maxRetriesPerRequest: null,
        lazyConnect: true,
      });
      this.publisher.on('error', () => undefined);
      this.subscriber.on('error', () => undefined);
      void this.subscriber.connect().then(() => {
        this.redisReady = true;
        this.subscriber?.on('message', (ch, message) => {
          try {
            const event = JSON.parse(message) as BatchProgressEvent;
            this.local.emit(ch, event);
          } catch {
            /* ignore malformed */
          }
        });
      });
    } catch {
      this.publisher = null;
      this.subscriber = null;
    }
  }

  async publish(event: BatchProgressEvent): Promise<void> {
    const ch = channel(event.batchId);
    if (this.publisher) {
      try {
        if (this.publisher.status !== 'ready') {
          await this.publisher.connect();
        }
        await this.publisher.publish(ch, JSON.stringify(event));
        return;
      } catch {
        /* fallback local */
      }
    }
    this.local.emit(ch, event);
  }

  async subscribe(
    batchId: string,
    listener: (event: BatchProgressEvent) => void,
  ): Promise<() => void> {
    const ch = channel(batchId);
    this.local.on(ch, listener);
    if (this.subscriber) {
      try {
        if (this.subscriber.status !== 'ready') {
          await this.subscriber.connect();
        }
        await this.subscriber.subscribe(ch);
      } catch {
        /* ok — listener local permanece */
      }
    }

    return () => {
      this.local.off(ch, listener);
      if (this.local.listenerCount(ch) === 0) {
        void this.subscriber?.unsubscribe(ch);
      }
    };
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([
      this.publisher?.quit(),
      this.subscriber?.quit(),
    ]);
  }
}
