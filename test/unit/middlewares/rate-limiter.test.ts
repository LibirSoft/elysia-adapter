import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import type { AsenaContext, BaseMiddleware } from '@asenajs/asena/adapter';
import { RateLimiterMiddleware, type RateLimiterOptions } from '../../../lib/middlewares';
import { middleware, route, startAdapter, stopAdapters } from '../support/adapter';

afterEach(stopAdapters);

function asMiddleware(instance: RateLimiterMiddleware): BaseMiddleware {
  return middleware((context, next) => instance.handle(context, next));
}

async function limitedApp(instance: RateLimiterMiddleware) {
  return startAdapter((adapter) => {
    adapter.registerRoute(
      route('GET', '/hit', (ctx: AsenaContext<any, any>) => ctx.send({ ok: true }), {
        middlewares: [asMiddleware(instance)],
      }),
    );
  });
}

const byHeader = (ctx: AsenaContext<any, any>) => ctx.req.headers.get('x-key') ?? 'none';

class SmallLimiter extends RateLimiterMiddleware {
  protected override readonly maxBuckets = 2;

  public constructor(options: RateLimiterOptions) {
    super(options);
  }

  public keys(): string[] {
    return [...this.buckets.keys()];
  }
}

describe('RateLimiterMiddleware', () => {
  it('keeps one bucket per key', async () => {
    const app = await limitedApp(new RateLimiterMiddleware({ capacity: 1, refillRate: 0, keyGenerator: byHeader }));
    const hit = (key: string) => app.fetch('/hit', { headers: { 'x-key': key } }).then((r) => r.status);

    expect(await hit('a')).toBe(200);
    expect(await hit('a')).toBe(429);
    expect(await hit('b')).toBe(200);
    expect(await hit('b')).toBe(429);
  });

  it('keys on the request IP when keyGenerator is absent', async () => {
    const seen: (string | null)[] = [];
    const ip = middleware(async (ctx, next) => {
      seen.push(ctx.getRequestIp());
      await next();
    });
    const limiter = new SmallLimiter({ capacity: 1, refillRate: 0 });
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/hit', (ctx: AsenaContext<any, any>) => ctx.send({ ok: true }), {
          middlewares: [ip, asMiddleware(limiter)],
        }),
      );
    });

    expect((await app.fetch('/hit')).status).toBe(200);
    expect((await app.fetch('/hit', { headers: { 'x-key': 'other' } })).status).toBe(429);
    expect(seen[0]).toBeString();
    expect(limiter.keys()).toEqual([seen[0]!]);
  });

  it('uses the defaults: capacity 100, refill 10 per second', async () => {
    const app = await limitedApp(new RateLimiterMiddleware({ keyGenerator: () => 'one' }));
    const response = await app.fetch('/hit');

    expect(response.status).toBe(200);
    expect(response.headers.get('x-ratelimit-limit')).toBe('100');
    expect(response.headers.get('x-ratelimit-remaining')).toBe('99');
  });

  it('answers 429 with the limit headers and a Retry-After', async () => {
    const app = await limitedApp(new RateLimiterMiddleware({ capacity: 1, refillRate: 0.5, keyGenerator: () => 'k' }));

    expect((await app.fetch('/hit')).status).toBe(200);

    const limited = await app.fetch('/hit');

    expect(limited.status).toBe(429);
    expect(await limited.text()).toBe('Too Many Requests');
    expect(limited.headers.get('x-ratelimit-limit')).toBe('1');
    expect(limited.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(limited.headers.get('retry-after')).toBe('2');
  });

  it('sends no Retry-After when the bucket never refills', async () => {
    const app = await limitedApp(new RateLimiterMiddleware({ capacity: 1, refillRate: 0, keyGenerator: () => 'k' }));

    await app.fetch('/hit');

    const limited = await app.fetch('/hit');

    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeNull();
  });

  it('does not run the handler for a rejected request', async () => {
    let calls = 0;
    const limiter = new RateLimiterMiddleware({ capacity: 1, refillRate: 0, keyGenerator: () => 'k' });
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route(
          'GET',
          '/hit',
          (ctx: AsenaContext<any, any>) => {
            calls++;

            return ctx.send({ ok: true });
          },
          { middlewares: [asMiddleware(limiter)] },
        ),
      );
    });

    await app.fetch('/hit');
    await app.fetch('/hit');

    expect(calls).toBe(1);
  });

  it('drops a bucket that refilled to capacity before evicting an active one', async () => {
    const limiter = new SmallLimiter({ capacity: 1, refillRate: 20, keyGenerator: byHeader });
    const app = await limitedApp(limiter);
    const hit = (key: string) => app.fetch('/hit', { headers: { 'x-key': key } }).then((r) => r.status);

    await hit('a');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await hit('b');
    await hit('c');

    expect(limiter.keys().sort()).toEqual(['b', 'c']);
  });

  it('evicts the least recently used bucket when every bucket is active', async () => {
    const limiter = new SmallLimiter({ capacity: 2, refillRate: 0, keyGenerator: byHeader });
    const app = await limitedApp(limiter);
    const hit = (key: string) => app.fetch('/hit', { headers: { 'x-key': key } }).then((r) => r.status);

    await hit('a');
    await hit('b');
    await hit('a');
    await hit('c');

    expect(limiter.keys()).toEqual(['a', 'c']);
  });

  it('keeps admitting a key when the wall clock steps backwards', async () => {
    const app = await limitedApp(new RateLimiterMiddleware({ capacity: 2, refillRate: 10, keyGenerator: () => 'k' }));
    const realNow = Date.now();

    expect((await app.fetch('/hit')).status).toBe(200);

    const clock = spyOn(Date, 'now').mockReturnValue(realNow - 3_600_000);

    try {
      expect((await app.fetch('/hit')).status).toBe(200);
    } finally {
      clock.mockRestore();
    }
  });

  it('never takes tokens away when the clock it reads goes backwards', async () => {
    const app = await limitedApp(new RateLimiterMiddleware({ capacity: 2, refillRate: 10, keyGenerator: () => 'k' }));
    const realNow = performance.now();

    expect((await app.fetch('/hit')).status).toBe(200);

    const clock = spyOn(performance, 'now').mockReturnValue(realNow - 3_600_000);

    try {
      expect((await app.fetch('/hit')).status).toBe(200);
    } finally {
      clock.mockRestore();
    }
  });

  it('rejects options that cannot describe a bucket', () => {
    expect(() => new RateLimiterMiddleware({ capacity: 0 })).toThrow('capacity');
    expect(() => new RateLimiterMiddleware({ capacity: Number.NaN })).toThrow('capacity');
    expect(() => new RateLimiterMiddleware({ refillRate: -1 })).toThrow('refillRate');
    expect(() => new RateLimiterMiddleware({ refillRate: Number.POSITIVE_INFINITY })).toThrow('refillRate');
  });
});
