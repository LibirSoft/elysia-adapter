import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { HttpException } from '@asenajs/asena/adapter';
import { InvalidCookieSignature, NotFoundError, status } from 'elysia';
import type { ElysiaContextWrapper } from '../../../lib/ElysiaContextWrapper';
import { middleware, recordingLogger, route, startAdapter, stopAdapters } from '../support/adapter';

afterEach(stopAdapters);

const CONTEXT_KEYS = ['body', 'query', 'headers', 'cookie', 'params', 'route', 'server'] as const;

function thrower(value: () => unknown) {
  return () => {
    throw value();
  };
}

describe('the error glue', () => {
  it("hands the error handler a context with every property Elysia's static analysis could drop", async () => {
    let seen: Record<string, boolean> | undefined;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route(
          'POST',
          '/boom/:id',
          thrower(() => new Error('boom')),
        ),
      );
      adapter.onError((_error, ctx: ElysiaContextWrapper) => {
        const raw = ctx.context as unknown as Record<string, unknown>;

        seen = Object.fromEntries(CONTEXT_KEYS.map((key) => [key, raw[key] !== undefined]));

        return Response.json({ ok: true });
      });
    });

    await app.fetch('/boom/1?q=1', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'a=1' },
      body: '{}',
    });

    expect(seen).toEqual(Object.fromEntries(CONTEXT_KEYS.map((key) => [key, true])));
  });

  it('keeps a 200 the error handler answers with (B24)', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route(
          'GET',
          '/boom',
          thrower(() => new Error('boom')),
        ),
      );
      adapter.onError(() => new Response('fine', { status: 200, headers: { 'content-type': 'text/plain' } }));
    });
    const response = await app.fetch('/boom');

    expect([response.status, response.headers.get('content-type'), await response.text()]).toEqual([
      200,
      'text/plain',
      'fine',
    ]);
  });

  it('hands thrown null, undefined, Response and status() values to the handler unchanged', async () => {
    const thrownResponse = new Response('thrown', { status: 299 });
    const thrownStatus = status(418, 'teapot');
    const values: Record<string, unknown> = {
      null: null,
      undefined,
      response: thrownResponse,
      status: thrownStatus,
    };
    const seen: unknown[] = [];
    const app = await startAdapter((adapter) => {
      for (const [name, value] of Object.entries(values)) {
        adapter.registerRoute(
          route(
            'GET',
            `/h/${name}`,
            thrower(() => value),
          ),
        );
        adapter.registerRoute(
          route('GET', `/m/${name}`, (ctx) => ctx.send('never'), { middlewares: [middleware(thrower(() => value))] }),
        );
      }

      adapter.onError((error) => {
        seen.push(error);

        return new Response('handled', { status: 520 });
      });
    });

    for (const where of ['h', 'm']) {
      seen.length = 0;

      for (const name of Object.keys(values)) {
        expect({ where, name, status: (await app.fetch(`/${where}/${name}`)).status }).toEqual({
          where,
          name,
          status: 520,
        });
      }

      expect(seen).toEqual(Object.values(values));
      expect(seen[2]).toBe(thrownResponse);
      expect(seen[3]).toBe(thrownStatus);
    }
  });

  it('answers the adapter default when the error handler throws, logs once, and keeps serving', async () => {
    const { logger, entries } = recordingLogger();
    const consoleError = spyOn(console, 'error');
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route(
          'GET',
          '/boom',
          thrower(() => new Error('secret-original')),
        ),
      );
      adapter.registerRoute(route('GET', '/ok', (ctx) => ctx.send('ok')));
      adapter.onError(() => {
        throw new Error('handler-exploded');
      });
    }, logger);

    try {
      const response = await app.fetch('/boom');

      expect([response.status, response.headers.get('content-type'), await response.text()]).toEqual([
        500,
        'application/json',
        '{"error":"Internal Server Error"}',
      ]);
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }

    const lines = entries.filter((entry) => entry.meta?.status === 500);

    expect(lines).toHaveLength(1);
    expect(Bun.inspect(lines[0].meta)).toContain('secret-original');
    expect(Bun.inspect(lines[0].meta)).toContain('handler-exploded');
    expect((await app.fetch('/ok')).status).toBe(200);
  });

  it('writes no log line of its own when the application answers (core logs the @Catch answer)', async () => {
    const { logger, entries } = recordingLogger();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route(
          'GET',
          '/boom',
          thrower(() => new Error('answered-error')),
        ),
      );
      adapter.onError(() => new Response('handled', { status: 520 }));
    }, logger);

    await app.fetch('/boom');

    expect(entries.filter((entry) => Bun.inspect(entry.meta).includes('answered-error'))).toEqual([]);
  });

  it('answers with the handler response when the logger has no debug method', async () => {
    const { logger } = recordingLogger();
    const app = await startAdapter(
      (adapter) => {
        adapter.registerRoute(
          route(
            'GET',
            '/boom',
            thrower(() => new Error('boom')),
          ),
        );
        adapter.onError(() => new Response('handled', { status: 503 }));
      },
      { ...logger, debug: undefined },
    );

    expect((await app.fetch('/boom')).status).toBe(503);
  });

  it('keeps status, headers and two Set-Cookie values of a not-found answer, and reports path and method', async () => {
    let request: unknown;
    const app = await startAdapter((adapter) => {
      adapter.onNotFound((_ctx, notFound) => {
        request = notFound;

        const headers = new Headers({ 'x-nf': 'yes', 'content-type': 'application/json' });

        headers.append('set-cookie', 'a=1');
        headers.append('set-cookie', 'b=2');

        return new Response('{"missing":true}', { status: 410, headers });
      });
    });
    const response = await app.fetch('/nowhere/x?y=1', { method: 'POST' });

    expect(response.status).toBe(410);
    expect(response.headers.get('x-nf')).toBe('yes');
    expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
    expect(await response.json()).toEqual({ missing: true });
    expect(request).toEqual({ path: '/nowhere/x', method: 'POST' });
  });

  it('answers the default 404 when the not-found handler declines or throws', async () => {
    let mode: 'declines' | 'throws' = 'declines';
    const app = await startAdapter((adapter) => {
      adapter.onNotFound(() => {
        if (mode === 'throws') throw new Error('nf-exploded');

        return undefined;
      });
    });

    for (const current of ['declines', 'throws'] as const) {
      mode = current;

      const response = await app.fetch('/nowhere');

      expect([current, response.status, await response.json()]).toEqual([current, 404, { error: 'Not Found' }]);
    }
  });

  it('merges headers staged before the throw into the error answer', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/staged', (ctx) => {
          ctx.setResponseHeader!('x-staged', 'kept');

          throw new HttpException(409, { error: 'conflict' });
        }),
      );
    });
    const response = await app.fetch('/staged');

    expect([response.status, response.headers.get('x-staged'), await response.json()]).toEqual([
      409,
      'kept',
      { error: 'conflict' },
    ]);
  });

  it("translates Elysia's ParseError to HttpException(400) and gives other Elysia errors the adapter default", async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('POST', '/json', async (ctx) => ctx.send({ body: await ctx.getBody() })));
      adapter.registerRoute(
        route(
          'GET',
          '/cookie',
          thrower(() => new InvalidCookieSignature('session')),
        ),
      );
    });
    const parse = await app.fetch('/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":',
    });

    expect([parse.status, await parse.text()]).toEqual([400, 'Bad Request']);

    const cookie = await app.fetch('/cookie');

    expect([cookie.status, await cookie.json()]).toEqual([500, { error: 'Internal Server Error' }]);
  });

  it('runs the global middlewares around the 400 for a malformed JSON body, which fails before any derive (B34)', async () => {
    const seen: unknown[] = [];
    const app = await startAdapter((adapter) => {
      adapter.use(
        middleware(async (ctx: ElysiaContextWrapper, next) => {
          seen.push('in');
          await next();
          seen.push(ctx.res.status);
        }),
      );
      adapter.registerRoute(route('POST', '/plain', (ctx) => ctx.send('ignored the body')));
    });
    const response = await app.fetch('/plain', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad',
    });

    expect(response.status).toBe(400);
    expect(seen).toEqual(['in', 400]);
  });

  it('runs the route middlewares after the globals before answering a malformed JSON body, so a guard still answers', async () => {
    const seen: string[] = [];
    const app = await startAdapter((adapter) => {
      adapter.use(
        middleware(async (_ctx, next) => {
          seen.push('global');
          await next();
        }),
      );
      adapter.registerRoute(
        route('POST', '/guarded', (ctx) => ctx.send('never'), {
          middlewares: [
            middleware(async (_ctx, next) => {
              seen.push('controller');
              await next();
            }),
            middleware(() => {
              seen.push('guard');

              return new Response('Unauthorized', { status: 401 });
            }),
          ],
        }),
      );
      adapter.registerRoute(
        route('POST', '/open', (ctx) => ctx.send('never'), {
          middlewares: [
            middleware(async (ctx: ElysiaContextWrapper, next) => {
              seen.push('route:in');
              await next();
              seen.push(`route:${ctx.res.status}`);
            }),
          ],
        }),
      );
    });
    const malformed = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' };
    const guarded = await app.fetch('/guarded', malformed);

    expect([guarded.status, await guarded.text()]).toEqual([401, 'Unauthorized']);
    expect(seen.splice(0)).toEqual(['global', 'controller', 'guard']);

    expect((await app.fetch('/open', malformed)).status).toBe(400);
    expect(seen).toEqual(['global', 'route:in', 'route:400']);
  });

  it('answers a NotFoundError thrown on a matched route through the not-found handler, without a second global run', async () => {
    let globalRuns = 0;
    const reported: unknown[] = [];
    const app = await startAdapter((adapter) => {
      adapter.use(
        middleware(async (_ctx, next) => {
          globalRuns++;
          await next();
        }),
      );
      adapter.registerRoute(
        route(
          'GET',
          '/nf/:id',
          thrower(() => new NotFoundError()),
        ),
      );
      adapter.onNotFound((ctx: ElysiaContextWrapper, info) => {
        reported.push(ctx.routePattern, info);

        return new Response('custom miss', { status: 404 });
      });
    });
    const response = await app.fetch('/nf/1');

    expect([response.status, await response.text()]).toEqual([404, 'custom miss']);
    expect(reported).toEqual(['/nf/:id', { path: '/nf/1', method: 'GET' }]);
    expect(globalRuns).toBe(1);
  });

  it('hands an application error that carries code NOT_FOUND to the error handler, not the not-found handler', async () => {
    const handled: unknown[] = [];
    let notFoundCalls = 0;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route(
          'GET',
          '/domain',
          thrower(() => Object.assign(new Error('missing order'), { code: 'NOT_FOUND' })),
        ),
      );
      adapter.registerRoute(
        route(
          'GET',
          '/plain',
          thrower(() => ({ code: 'NOT_FOUND' })),
        ),
      );
      adapter.onError((error) => {
        handled.push(error);

        return new Response('conflict', { status: 409 });
      });
      adapter.onNotFound(() => {
        notFoundCalls++;

        return new Response('miss', { status: 404 });
      });
    });

    expect((await app.fetch('/domain')).status).toBe(409);
    expect((await app.fetch('/plain')).status).toBe(409);
    expect(handled).toEqual([expect.objectContaining({ message: 'missing order' }), { code: 'NOT_FOUND' }]);
    expect(notFoundCalls).toBe(0);
  });

  it("gives a global middleware on an unmatched path a cookie jar built by Elysia's parseCookie; getBody is {}", async () => {
    const seen: Record<string, unknown> = {};
    const { logger, entries } = recordingLogger();
    const app = await startAdapter((adapter) => {
      adapter.use(
        middleware(async (ctx: ElysiaContextWrapper, next) => {
          seen.cookie = await ctx.getCookie('a');
          seen.body = await ctx.getBody();
          seen.header = ctx.headers['x-h'];
          await ctx.setCookie('b', '1');
          await ctx.deleteCookie('a');
          await next();
        }),
      );
    }, logger);
    const response = await app.fetch('/wp-login.php', { headers: { cookie: 'a=1', 'x-h': 'v' } });

    expect(response.status).toBe(404);
    expect(seen).toEqual({ cookie: '1', body: {}, header: 'v' });
    expect(response.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^b=1/),
      expect.stringMatching(/^a=; Max-Age=0; Path=\/; Expires=/),
    ]);
    expect(entries.filter((entry) => entry.level === 'error')).toEqual([]);
  });
});
