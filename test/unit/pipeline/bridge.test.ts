import { afterEach, describe, expect, it } from 'bun:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ASENA_CONTEXT_CONTRACT, type AsenaContext } from '@asenajs/asena/adapter';
import { defineContext } from '../../../lib/defineContext';
import { middleware, recordingLogger, route, startAdapter, stopAdapters } from '../support/adapter';

afterEach(stopAdapters);

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

interface Tracker {
  waiting: Set<string>;
  order: string[];
  track(name: string): ReturnType<typeof middleware>;
}

function tracker(): Tracker {
  const waiting = new Set<string>();
  const order: string[] = [];

  return {
    waiting,
    order,
    track: (name) =>
      middleware(async (_ctx: AsenaContext<any, any>, next) => {
        order.push(`${name}:in`);
        waiting.add(name);
        await next();
        waiting.delete(name);
        order.push(`${name}:out`);
      }),
  };
}

describe('the middleware bridge', () => {
  it('runs global -> controller -> route -> handler and unwinds in reverse', async () => {
    const t = tracker();
    const app = await startAdapter((adapter) => {
      adapter.use(t.track('global'));
      adapter.registerRoute(
        route(
          'GET',
          '/order',
          (ctx) => {
            t.order.push('handler');

            return ctx.send({ ok: true });
          },
          { middlewares: [t.track('controller'), t.track('route')] },
        ),
      );
    });

    expect((await app.fetch('/order')).status).toBe(200);
    expect(t.order).toEqual([
      'global:in',
      'controller:in',
      'route:in',
      'handler',
      'route:out',
      'controller:out',
      'global:out',
    ]);
  });

  it('leaves no middleware waiting on next() on any exit path', async () => {
    const t = tracker();
    const app = await startAdapter((adapter) => {
      adapter.use(t.track('global'));
      adapter.registerRoute(route('GET', '/ok', (ctx) => ctx.send('ok'), { middlewares: [t.track('route')] }));
      adapter.registerRoute(
        route('GET', '/false', (ctx) => ctx.send('never'), {
          middlewares: [t.track('route'), middleware(() => false)],
        }),
      );
      adapter.registerRoute(
        route('GET', '/response', (ctx) => ctx.send('never'), {
          middlewares: [t.track('route'), middleware(() => new Response('short', { status: 299 }))],
        }),
      );
      adapter.registerRoute(
        route('GET', '/throw-before', (ctx) => ctx.send('never'), {
          middlewares: [
            t.track('route'),
            middleware(() => {
              throw new Error('before');
            }),
          ],
        }),
      );
      adapter.registerRoute(
        route('GET', '/throw-after', (ctx) => ctx.send('ok'), {
          middlewares: [
            t.track('route'),
            middleware(async (_ctx, next) => {
              await next();
              throw new Error('after');
            }),
          ],
        }),
      );
      adapter.registerRoute(
        route(
          'GET',
          '/handler-throws',
          () => {
            throw new Error('handler');
          },
          { middlewares: [t.track('route')] },
        ),
      );

      const Contract = defineContext({
        body: {
          '~standard': { version: 1, vendor: 'unit', validate: () => ({ issues: [{ message: 'invalid' }] }) },
        },
      } as never);

      for (const path of ['/invalid', '/malformed']) {
        adapter.registerRoute(
          route('POST', path, (ctx) => ctx.send('never'), {
            middlewares: [t.track('route')],
            contextClass: Contract as never,
            contextContract: Contract[ASENA_CONTEXT_CONTRACT],
          }),
        );
      }
    });
    const statuses: Record<string, number> = {};
    const json = (body: string): RequestInit => ({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    const requests: [string, RequestInit?][] = [
      ['/ok'],
      ['/false'],
      ['/response'],
      ['/throw-before'],
      ['/throw-after'],
      ['/handler-throws'],
      ['/nowhere'],
      ['/invalid', json('{}')],
      ['/malformed', json('{"broken"')],
    ];

    const entered: Record<string, string[]> = {};

    for (const [path, init] of requests) {
      const before = t.order.length;

      statuses[path] = (await app.fetch(path, init)).status;
      await settle();
      entered[path] = t.order.slice(before).filter((step) => step.endsWith(':in'));

      expect({ path, waiting: [...t.waiting] }).toEqual({ path, waiting: [] });
    }

    expect(entered['/invalid']).toEqual(['global:in', 'route:in']);
    expect(entered['/malformed']).toEqual(['global:in', 'route:in']);

    expect(statuses).toEqual({
      '/ok': 200,
      '/false': 403,
      '/response': 299,
      '/throw-before': 500,
      '/throw-after': 500,
      '/handler-throws': 500,
      '/nowhere': 404,
      '/invalid': 400,
      '/malformed': 400,
    });
    expect(t.order.filter((step) => step === 'global:in').length).toBe(requests.length);
  });

  it('lets an outer middleware see the error answer after next() when the handler throws', async () => {
    let seen: number | undefined;
    const app = await startAdapter((adapter) => {
      adapter.use(
        middleware(async (ctx: AsenaContext<any, any>, next) => {
          await next();
          seen = ctx.res.status;
        }),
      );
      adapter.registerRoute(
        route('GET', '/boom', () => {
          throw new Error('boom');
        }),
      );
    });

    expect((await app.fetch('/boom')).status).toBe(500);
    expect(seen).toBe(500);
  });

  it('runs the downstream chain once when next() is called twice', async () => {
    let handlerRuns = 0;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route(
          'GET',
          '/twice',
          (ctx) => {
            handlerRuns++;

            return ctx.send('ok');
          },
          {
            middlewares: [
              middleware(async (_ctx, next) => {
                await next();
                await next();
              }),
            ],
          },
        ),
      );
    });

    expect((await app.fetch('/twice')).status).toBe(200);
    expect(handlerRuns).toBe(1);
  });

  it('answers through the error path when a middleware neither calls next() nor answers', async () => {
    const { logger, entries } = recordingLogger();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/silent', (ctx) => ctx.send('never'), { middlewares: [middleware(() => undefined)] }),
      );
    }, logger);

    expect((await app.fetch('/silent')).status).toBe(500);
    expect(entries.some((entry) => Bun.inspect(entry.meta).includes('neither called next()'))).toBe(true);
  });

  it('answers with the redirect a global or route middleware makes without returning it', async () => {
    const guard = middleware(async (ctx: AsenaContext<any, any>) => {
      ctx.redirect('/login');
    });
    const app = await startAdapter((adapter) => {
      adapter.use(guard, { include: ['/global'] });
      adapter.registerRoute(route('GET', '/global', (ctx) => ctx.send('never')));
      adapter.registerRoute(route('GET', '/route', (ctx) => ctx.send('never'), { middlewares: [guard] }));
    });

    for (const path of ['/global', '/route']) {
      const response = await app.fetch(path, { redirect: 'manual' });

      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('/login');
    }
  });

  it('answers with a Response a middleware returns after next(), and with the headers it sets on res', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/replace', (ctx) => ctx.send('original'), {
          middlewares: [
            middleware(async (_ctx, next) => {
              await next();

              return new Response('replaced', { status: 201 });
            }),
          ],
        }),
      );
      adapter.registerRoute(
        route('GET', '/nothing', () => undefined, {
          middlewares: [
            middleware(async (ctx: AsenaContext<any, any>, next) => {
              await next();
              ctx.res.headers.set('x-seen', String(ctx.res.status));
            }),
          ],
        }),
      );
    });
    const replaced = await app.fetch('/replace');

    expect([replaced.status, await replaced.text()]).toEqual([201, 'replaced']);

    const nothing = await app.fetch('/nothing');

    expect([nothing.status, nothing.headers.get('x-seen'), await nothing.text()]).toEqual([200, '200', '']);
  });

  it('answers with the Response a middleware assigns to ctx.res after next(), and the outer middleware sees it', async () => {
    const seen: string[] = [];
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/assigned', (ctx) => ctx.send('original'), {
          middlewares: [
            middleware(async (ctx: AsenaContext<any, any>, next) => {
              await next();
              seen.push(await ctx.res.clone().text());
            }),
            middleware(async (ctx: AsenaContext<any, any>, next) => {
              await next();
              ctx.res = new Response('assigned', { status: 202 });
            }),
          ],
        }),
      );
    });
    const response = await app.fetch('/assigned');

    expect([response.status, await response.text(), seen]).toEqual([202, 'assigned', ['assigned']]);
  });

  it('gives res before next() a placeholder whose headers reach the answer on every exit path', async () => {
    const seen: unknown[] = [];
    const app = await startAdapter((adapter) => {
      adapter.use(
        middleware(async (ctx: AsenaContext<any, any>, next) => {
          seen.push(ctx.res instanceof Response);
          ctx.res.headers.set('x-pre', '1');
          await next();
        }),
      );
      adapter.registerRoute(route('GET', '/response', (ctx) => ctx.send('ok')));
      adapter.registerRoute(route('GET', '/value', (() => ({ ok: true })) as never));
      adapter.registerRoute(
        route('GET', '/boom', () => {
          throw new Error('boom');
        }),
      );
      adapter.registerRoute(
        route('GET', '/guarded', (ctx) => ctx.send('never'), {
          middlewares: [middleware(() => new Response('short', { status: 299 }))],
        }),
      );
    });

    for (const [path, status] of [
      ['/response', 200],
      ['/value', 200],
      ['/boom', 500],
      ['/guarded', 299],
      ['/nowhere', 404],
    ] as const) {
      const response = await app.fetch(path);

      expect([path, response.status, response.headers.get('x-pre')]).toEqual([path, status, '1']);
    }

    expect(seen).toEqual([true, true, true, true, true]);
  });

  it('runs the chain once for HEAD on a GET route, and for /items/ as for /items', async () => {
    let runs = 0;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/items', (ctx) => ctx.send('items'), {
          middlewares: [
            middleware(async (_ctx, next) => {
              runs++;
              await next();
            }),
          ],
        }),
      );
    });

    expect((await app.fetch('/items', { method: 'HEAD' })).status).toBe(200);
    expect(runs).toBe(1);
    expect(await (await app.fetch('/items/')).text()).toBe('items');
    expect(runs).toBe(2);
  });

  it("hands an override middleware Elysia's own context", async () => {
    let received: unknown;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/raw', (ctx) => ctx.send('ok'), {
          middlewares: [
            middleware(async (ctx, next) => {
              received = ctx;
              await next();
            }, true),
          ],
        }),
      );
    });

    await app.fetch('/raw?x=1');

    expect((received as { query: unknown }).query).toEqual({ x: '1' });
    expect(typeof (received as { send?: unknown }).send).toBe('undefined');
  });

  it('carries an AsyncLocalStorage store entered around next() into the handler', async () => {
    const storage = new AsyncLocalStorage<string>();
    const app = await startAdapter((adapter) => {
      adapter.use(
        middleware(async (ctx: AsenaContext<any, any>, next) => {
          await storage.run(ctx.headers['x-id'], next);
        }),
      );
      adapter.registerRoute(route('GET', '/als', (ctx) => ctx.send({ store: storage.getStore() ?? null })));
    });
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, i) => app.fetch('/als', { headers: { 'x-id': `r${i}` } })),
    );

    expect(await Promise.all(responses.map((response) => response.json()))).toEqual(
      Array.from({ length: 10 }, (_, i) => ({ store: `r${i}` })),
    );
  });

  it('keeps frames and values apart across 50 concurrent requests', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/value', (ctx) => ctx.send({ value: ctx.getValue('id') }), {
          middlewares: [
            middleware(async (ctx: AsenaContext<any, any>, next) => {
              const id = await ctx.getQuery('id');

              ctx.setValue('id', id);
              await new Promise((resolve) => setTimeout(resolve, Number(id) % 5));
              await next();
              ctx.res.headers.set('x-id', String(id));
            }),
          ],
        }),
      );
    });
    const responses = await Promise.all(Array.from({ length: 50 }, (_, i) => app.fetch(`/value?id=${i}`)));
    const bodies = await Promise.all(responses.map((response) => response.json()));

    expect(bodies).toEqual(Array.from({ length: 50 }, (_, i) => ({ value: String(i) })));
    expect(responses.map((response) => response.headers.get('x-id'))).toEqual(
      Array.from({ length: 50 }, (_, i) => String(i)),
    );
  });

  it('applies include / exclude patterns of a global middleware to matched and unmatched paths', async () => {
    const stamped: string[] = [];
    const app = await startAdapter((adapter) => {
      adapter.use(
        middleware(async (ctx: AsenaContext<any, any>, next) => {
          stamped.push(new URL(ctx.req.url).pathname);
          await next();
        }),
        { include: ['/api/*'], exclude: ['/api/health'] },
      );
      adapter.registerRoute(route('GET', '/api/data', (ctx) => ctx.send('data')));
      adapter.registerRoute(route('GET', '/api/health', (ctx) => ctx.send('health')));
      adapter.registerRoute(route('GET', '/other', (ctx) => ctx.send('other')));
    });

    for (const path of ['/api/data', '/api/health', '/other', '/api/missing', '/missing']) await app.fetch(path);

    expect(stamped).toEqual(['/api/data', '/api/missing']);
  });

  it('serves a route path handed over without a leading slash', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', 'plain/y', (ctx) => ctx.send('plain')));
    });

    expect(await (await app.fetch('/plain/y')).text()).toBe('plain');
  });

  it('keeps every Set-Cookie a middleware appends on res, before or after next()', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/before', (ctx) => ctx.send('x'), {
          middlewares: [
            middleware(async (ctx: AsenaContext<any, any>, next) => {
              ctx.res.headers.append('set-cookie', 'a=1');
              ctx.res.headers.append('set-cookie', 'b=2');
              await next();
            }),
          ],
        }),
      );
      adapter.registerRoute(
        route('GET', '/after', (() => ({ ok: true })) as never, {
          middlewares: [
            middleware(async (ctx: AsenaContext<any, any>, next) => {
              await next();
              ctx.res.headers.append('set-cookie', 'c=3');
              ctx.res.headers.append('set-cookie', 'd=4');
            }),
          ],
        }),
      );
      adapter.registerRoute(
        route('GET', '/stream', (ctx: AsenaContext<any, any>) => ctx.streamText(async (s) => s.write('t')), {
          middlewares: [
            middleware(async (ctx: AsenaContext<any, any>, next) => {
              ctx.res.headers.append('set-cookie', 'e=5');
              await next();
              ctx.res.headers.append('set-cookie', 'f=6');
            }),
          ],
        }),
      );
    });

    expect((await app.fetch('/before')).headers.getSetCookie()).toEqual(['a=1', 'b=2']);
    expect((await app.fetch('/after')).headers.getSetCookie()).toEqual(['c=3', 'd=4']);

    const streamed = await app.fetch('/stream');

    expect([await streamed.text(), streamed.headers.getSetCookie()]).toEqual(['t', ['e=5', 'f=6']]);
  });

  it('merges res headers into the staged ones instead of replacing them', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/merged', (ctx) => ctx.send('x'), {
          middlewares: [
            middleware(async (ctx: AsenaContext<any, any>, next) => {
              ctx.appendResponseHeader('Vary', 'Origin');
              ctx.appendResponseHeader('Set-Cookie', 'a=1');
              ctx.res.headers.append('vary', 'Accept');
              ctx.res.headers.append('set-cookie', 'b=2');
              await next();
              ctx.appendResponseHeader('Set-Cookie', 'c=3');
            }),
          ],
        }),
      );
    });
    const response = await app.fetch('/merged');

    expect([response.headers.get('vary'), response.headers.getSetCookie()]).toEqual([
      'Origin, Accept',
      ['a=1', 'b=2', 'c=3'],
    ]);
  });
});
