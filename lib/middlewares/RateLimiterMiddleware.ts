import type { Context } from '../defaults/Context';
import { MiddlewareService } from '../defaults/MiddlewareService';

export interface RateLimiterOptions {
  /** Bucket size: the burst a key may send, and the `X-RateLimit-Limit` value. Default `100`. */
  capacity?: number;
  /** Tokens added back per second; `0` never refills. Default `10`. */
  refillRate?: number;
  /** The bucket key of a request. Default: the client IP, or `'unknown'` when there is none (unix socket). */
  keyGenerator?: (context: Context) => string;
}

interface Bucket {
  tokens: number;
  updated: number;
}

export class RateLimiterMiddleware extends MiddlewareService {
  protected readonly options: RateLimiterOptions;

  protected readonly buckets = new Map<string, Bucket>();

  protected readonly maxBuckets: number = 10_000;

  private readonly capacity: number;

  private readonly refillRate: number;

  public constructor(options: RateLimiterOptions = {}) {
    super();
    this.options = options;
    this.capacity = options.capacity ?? 100;
    this.refillRate = options.refillRate ?? 10;

    if (!Number.isFinite(this.capacity) || this.capacity <= 0) {
      throw new Error(`RateLimiterMiddleware: capacity must be a positive number, got ${this.capacity}`);
    }

    if (!Number.isFinite(this.refillRate) || this.refillRate < 0) {
      throw new Error(`RateLimiterMiddleware: refillRate must be a non-negative number, got ${this.refillRate}`);
    }
  }

  public async handle(context: Context, next: () => Promise<void>): Promise<Response | void> {
    const key = this.options.keyGenerator ? this.options.keyGenerator(context) : (context.getRequestIp() ?? 'unknown');
    const now = performance.now();
    const bucket = this.take(key, now);
    const limit = String(this.capacity);

    if (bucket.tokens < 1) {
      const headers: Record<string, string> = {
        'X-RateLimit-Limit': limit,
        'X-RateLimit-Remaining': '0',
      };

      if (this.refillRate > 0) headers['Retry-After'] = String(Math.ceil((1 - bucket.tokens) / this.refillRate));

      return new Response('Too Many Requests', { status: 429, headers });
    }

    bucket.tokens -= 1;
    context.setResponseHeader?.('X-RateLimit-Limit', limit);
    context.setResponseHeader?.('X-RateLimit-Remaining', String(Math.floor(bucket.tokens)));

    return next();
  }

  private take(key: string, now: number): Bucket {
    const existing = this.buckets.get(key);

    if (existing) {
      this.buckets.delete(key);
      this.buckets.set(key, this.refill(existing, now));

      return existing;
    }

    if (this.buckets.size >= this.maxBuckets) this.evict(now);

    const bucket = { tokens: this.capacity, updated: now };

    this.buckets.set(key, bucket);

    return bucket;
  }

  private refill(bucket: Bucket, now: number): Bucket {
    bucket.tokens = Math.min(
      this.capacity,
      bucket.tokens + (Math.max(0, now - bucket.updated) / 1000) * this.refillRate,
    );
    bucket.updated = now;

    return bucket;
  }

  private evict(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (this.refill(bucket, now).tokens >= this.capacity) this.buckets.delete(key);
    }

    if (this.buckets.size >= this.maxBuckets) this.buckets.delete(this.buckets.keys().next().value);
  }
}
