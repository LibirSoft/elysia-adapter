import { afterEach, describe, expect, it } from 'bun:test';
import { type BaseValidator, isHttpException, isValidationError } from '@asenajs/asena/adapter';
import { t, ValidationError as ElysiaValidationError } from 'elysia';
import { ValidationError } from '../../../lib/errors';
import { middleware, recordingLogger, route, startAdapter, stopAdapters } from '../support/adapter';

afterEach(stopAdapters);

const JSON_HEADERS = { 'content-type': 'application/json' };
const FORM_HEADERS = { 'content-type': 'application/x-www-form-urlencoded' };
const UUID = '3f2b8c4e-6a1d-4f7e-9b2a-5c8d1e0f4a6b';

type Factories = Partial<Record<'json' | 'form' | 'query' | 'param' | 'header', () => unknown>>;

function validator(factories: Factories): BaseValidator<any> {
  const result: Record<string, { handle: () => unknown; override: boolean }> = {};

  for (const [key, factory] of Object.entries(factories)) result[key] = { handle: factory, override: false };

  return result as BaseValidator<any>;
}

const userSchema = () =>
  t.Object({ name: t.String({ minLength: 1 }), email: t.String({ format: 'email' }), age: t.Optional(t.Number()) });

interface Calls {
  handler: number;
}

function targetRoutes(calls: Calls, validatorCache: boolean) {
  const extra = (factories: Factories) => ({ validator: validator(factories), validatorCache });

  return [
    route(
      'POST',
      '/users',
      async (ctx) => {
        calls.handler++;

        return ctx.send(await ctx.getBody(), 201);
      },
      extra({ json: userSchema }),
    ),
    route(
      'GET',
      '/users/:id',
      (ctx) => {
        calls.handler++;

        return ctx.send({ id: ctx.getParam('id') });
      },
      extra({ param: () => t.Object({ id: t.String({ format: 'uuid' }) }) }),
    ),
    route(
      'GET',
      '/users',
      async (ctx) => {
        calls.handler++;

        return ctx.send({ page: await ctx.getQuery('page') });
      },
      extra({ query: () => t.Object({ page: t.Numeric() }) }),
    ),
    route(
      'POST',
      '/form',
      async (ctx) => {
        calls.handler++;

        return ctx.send({ form: await ctx.getParseBody() });
      },
      extra({ form: () => t.Object({ title: t.String({ minLength: 1 }) }) }),
    ),
    route(
      'GET',
      '/header',
      (ctx) => {
        calls.handler++;

        return ctx.send({ key: ctx.headers['x-api-key'] });
      },
      extra({ header: () => t.Object({ 'x-api-key': t.String({ minLength: 3 }) }) }),
    ),
  ];
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });

const failing: [string, string, RequestInit?][] = [
  ['json', '/users', json({ name: '', email: 'x' })],
  ['query', '/users?page=abc'],
  ['param', '/users/not-a-uuid'],
  ['form', '/form', { method: 'POST', headers: FORM_HEADERS, body: 'other=1' }],
  ['header', '/header'],
];

for (const validatorCache of [true, false]) {
  describe(`the legacy TypeBox validator (validatorCache: ${validatorCache})`, () => {
    it('rejects an invalid json body with 400 and hands a valid one to the handler', async () => {
      const calls = { handler: 0 };
      const app = await startAdapter((adapter) =>
        targetRoutes(calls, validatorCache).forEach((r) => adapter.registerRoute(r)),
      );

      expect((await app.fetch('/users', json({ name: '', email: 'a@b.test' }))).status).toBe(400);
      expect((await app.fetch('/users', json({ email: 'a@b.test' }))).status).toBe(400);
      expect((await app.fetch('/users', json({ name: 'ada', email: 'not-an-email' }))).status).toBe(400);
      expect(calls.handler).toBe(0);

      const withAge = await app.fetch('/users', json({ name: 'ada', email: 'ada@b.test', age: 36 }));

      expect([withAge.status, await withAge.json()]).toEqual([201, { name: 'ada', email: 'ada@b.test', age: 36 }]);

      const withoutAge = await app.fetch('/users', json({ name: 'ada', email: 'ada@b.test' }));

      expect([withoutAge.status, await withoutAge.json()]).toEqual([201, { name: 'ada', email: 'ada@b.test' }]);
    });

    it('rejects a non-UUID path parameter with 400 and passes a UUID', async () => {
      const calls = { handler: 0 };
      const app = await startAdapter((adapter) =>
        targetRoutes(calls, validatorCache).forEach((r) => adapter.registerRoute(r)),
      );

      expect((await app.fetch('/users/not-a-uuid')).status).toBe(400);
      expect(calls.handler).toBe(0);

      const ok = await app.fetch(`/users/${UUID}`);

      expect([ok.status, await ok.json()]).toEqual([200, { id: UUID }]);
    });

    it('rejects a non-numeric query with 400; getQuery still answers the raw string after the coercing schema', async () => {
      const calls = { handler: 0 };
      const app = await startAdapter((adapter) =>
        targetRoutes(calls, validatorCache).forEach((r) => adapter.registerRoute(r)),
      );

      expect((await app.fetch('/users?page=abc')).status).toBe(400);
      expect(calls.handler).toBe(0);

      const ok = await app.fetch('/users?page=2');

      expect([ok.status, await ok.json()]).toEqual([200, { page: '2' }]);
    });

    it('rejects a non-numeric path parameter under a coercing schema with 400; getParam keeps the raw string', async () => {
      const app = await startAdapter((adapter) => {
        for (const [path, schema] of [
          ['/numeric/:id', t.Numeric()],
          ['/number/:id', t.Number()],
        ] as const) {
          adapter.registerRoute(
            route('GET', path, (ctx) => ctx.send({ id: ctx.getParam('id') }), {
              validator: validator({ param: () => t.Object({ id: schema }) }),
              validatorCache,
            }),
          );
        }
      });

      for (const base of ['/numeric', '/number']) {
        const ok = await app.fetch(`${base}/5`);

        expect({ base, status: ok.status, body: await ok.json() }).toEqual({ base, status: 200, body: { id: '5' } });
        expect({ base, status: (await app.fetch(`${base}/abc`)).status }).toEqual({ base, status: 400 });
      }
    });

    it('rejects a non-numeric header under a coercing schema with 400; headers keep the raw string', async () => {
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('GET', '/count', (ctx) => ctx.send({ count: ctx.headers['x-count'] }), {
            validator: validator({ header: () => t.Object({ 'x-count': t.Numeric() }) }),
            validatorCache,
          }),
        );
      });
      const ok = await app.fetch('/count', { headers: { 'x-count': '5' } });

      expect([ok.status, await ok.json()]).toEqual([200, { count: '5' }]);
      expect((await app.fetch('/count', { headers: { 'x-count': 'abc' } })).status).toBe(400);
    });

    it('accepts one or many values for an array query property, as a route query schema does', async () => {
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('GET', '/tags', (ctx) => ctx.send('ok'), {
            validator: validator({ query: () => t.Object({ tags: t.Array(t.String()) }) }),
            validatorCache,
          }),
        );
      });

      expect((await app.fetch('/tags?tags=a')).status).toBe(200);
      expect((await app.fetch('/tags?tags=a&tags=b')).status).toBe(200);
      expect((await app.fetch('/tags?tags=a,b')).status).toBe(200);
      expect((await app.fetch('/tags')).status).toBe(400);
    });

    it('decodes a JSON object query property, as a route query schema does', async () => {
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('GET', '/filter', (ctx) => ctx.send('ok'), {
            validator: validator({ query: () => t.Object({ f: t.Object({ a: t.Number() }) }) }),
            validatorCache,
          }),
        );
      });

      expect((await app.fetch(`/filter?f=${encodeURIComponent('{"a":1}')}`)).status).toBe(200);
      const bad = await app.fetch(`/filter?f=${encodeURIComponent('{"a":"x"}')}`);

      expect(bad.status).toBe(400);
      expect(((await bad.json()) as { target: string }).target).toBe('query');
    });

    it('rejects a form body without the field with 400; getParseBody answers the validated form', async () => {
      const calls = { handler: 0 };
      const app = await startAdapter((adapter) =>
        targetRoutes(calls, validatorCache).forEach((r) => adapter.registerRoute(r)),
      );

      expect((await app.fetch('/form', { method: 'POST', headers: FORM_HEADERS, body: 'other=1' })).status).toBe(400);
      expect(calls.handler).toBe(0);

      const ok = await app.fetch('/form', { method: 'POST', headers: FORM_HEADERS, body: 'title=hello&extra=1' });

      expect([ok.status, await ok.json()]).toEqual([200, { form: { title: 'hello' } }]);
    });

    it('rejects a missing or short header with 400 and passes a valid one', async () => {
      const calls = { handler: 0 };
      const app = await startAdapter((adapter) =>
        targetRoutes(calls, validatorCache).forEach((r) => adapter.registerRoute(r)),
      );

      expect((await app.fetch('/header')).status).toBe(400);
      expect((await app.fetch('/header', { headers: { 'x-api-key': 'ab' } })).status).toBe(400);
      expect(calls.handler).toBe(0);

      const ok = await app.fetch('/header', { headers: { 'x-api-key': 'abc' } });

      expect([ok.status, await ok.json()]).toEqual([200, { key: 'abc' }]);
    });

    it('hands onError an HttpException with status 400, the Asena target, issues and the Elysia error as cause', async () => {
      const calls = { handler: 0 };
      const errors: unknown[] = [];
      const app = await startAdapter((adapter) => {
        targetRoutes(calls, validatorCache).forEach((r) => adapter.registerRoute(r));
        adapter.onError((error, ctx) => {
          errors.push(error);

          return ctx.send({ captured: true }, 499);
        });
      });

      for (const [target, path, init] of failing) {
        const before = errors.length;
        const response = await app.fetch(path, init);

        expect({ target, status: response.status }).toEqual({ target, status: 499 });
        expect(errors.length).toBe(before + 1);

        const error = errors[before] as ValidationError;

        expect({ target, validation: isValidationError(error), http: isHttpException(error) }).toEqual({
          target,
          validation: true,
          http: true,
        });
        expect(error).toBeInstanceOf(ValidationError);
        expect(error.status).toBe(400);
        expect(error.target).toBe(target);
        expect(error.issues.length).toBeGreaterThan(0);
        expect(error.cause).toBeInstanceOf(ElysiaValidationError);
      }

      expect(calls.handler).toBe(0);
    });

    it('answers 400 with the validation envelope when no onError is registered', async () => {
      const calls = { handler: 0 };
      const app = await startAdapter((adapter) =>
        targetRoutes(calls, validatorCache).forEach((r) => adapter.registerRoute(r)),
      );
      const response = await app.fetch('/users', json({ name: 42, email: 'a@b.test' }));

      expect(response.status).toBe(400);
      expect(response.headers.get('content-type')).toBe('application/json');
      expect(await response.json()).toEqual({
        error: 'Validation failed',
        target: 'json',
        issues: [{ path: ['name'], message: 'Expected string', code: '54' }],
      });
      expect(calls.handler).toBe(0);
      expect((await app.fetch('/users', json({ name: 'ada', email: 'ada@b.test' }))).status).toBe(201);
      expect(calls.handler).toBe(1);
    });

    it('gives getBody the validated body: unknown properties stripped, defaults and transforms applied', async () => {
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('POST', '/parsed', async (ctx) => ctx.send({ body: await ctx.getBody() }), {
            validator: validator({
              json: () =>
                t.Object({
                  name: t
                    .Transform(t.String())
                    .Decode((value) => value.trim())
                    .Encode((value) => value),
                  role: t.String({ default: 'member' }),
                }),
            }),
            validatorCache,
          }),
        );
      });
      const response = await app.fetch('/parsed', json({ name: '  ada  ', extra: 'dropped' }));

      expect([response.status, await response.json()]).toEqual([200, { body: { name: 'ada', role: 'member' } }]);
    });

    it('turns issue paths into segments: array indexes become numbers, JSON-pointer escapes are undone', async () => {
      const errors: ValidationError[] = [];
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('POST', '/paths', (ctx) => ctx.send('ok'), {
            validator: validator({
              json: () => t.Object({ tags: t.Array(t.Number()), 'a/b': t.String(), 'c~d': t.String() }),
            }),
            validatorCache,
          }),
        );
        adapter.onError((error, ctx) => {
          errors.push(error as ValidationError);

          return ctx.send('x', 499);
        });
      });

      await app.fetch('/paths', json({ tags: [1, 'x'], 'a/b': 3, 'c~d': 4 }));

      expect(errors[0].issues.map((issue) => issue.path)).toEqual([['tags', 1], ['a/b'], ['c~d']]);
    });

    it('runs the route middlewares before the validator, and not the handler on a failure', async () => {
      const order: string[] = [];
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('POST', '/ordered', (ctx) => (order.push('handler'), ctx.send('ok')), {
            middlewares: [
              middleware(async (_ctx, next) => {
                order.push('route');
                await next();
              }),
            ],
            validator: validator({
              json: () => {
                order.push('factory');

                return t.Object({ name: t.String({ minLength: 1 }) });
              },
            }),
            validatorCache,
          }),
        );
      });

      order.length = 0;
      expect((await app.fetch('/ordered', json({ name: '' }))).status).toBe(400);
      expect(order).toEqual(validatorCache ? ['route'] : ['route', 'factory']);
    });
  });
}

describe('schema factories', () => {
  it('validatorCache: true builds each schema once, at start', async () => {
    let factory = 0;
    let handler = 0;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('POST', '/cached', async (ctx) => (handler++, ctx.send(await ctx.getBody())), {
          validator: validator({ json: () => (factory++, t.Object({ count: t.Numeric() })) }),
          validatorCache: true,
        }),
      );
    });

    expect(factory).toBe(1);

    for (let i = 0; i < 3; i++) {
      const ok = await app.fetch('/cached', json({ count: '7' }));

      expect([ok.status, await ok.json()]).toEqual([200, { count: 7 }]);
      expect((await app.fetch('/cached', json({ count: 'x' }))).status).toBe(400);
    }

    expect(factory).toBe(1);
    expect(handler).toBe(3);
  });

  it('validatorCache: false resolves the schema on every request, so a dynamic schema takes effect', async () => {
    let factory = 0;
    let minLength = 1;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('POST', '/dynamic', (ctx) => ctx.send('ok'), {
          validator: validator({ json: () => (factory++, t.Object({ name: t.String({ minLength }) })) }),
          validatorCache: false,
        }),
      );
    });

    expect(factory).toBe(0);
    expect((await app.fetch('/dynamic', json({ name: 'ab' }))).status).toBe(200);

    minLength = 3;

    expect((await app.fetch('/dynamic', json({ name: 'ab' }))).status).toBe(400);
    expect(factory).toBe(2);
  });

  it('skips a factory that returns nothing, with a warning naming the route and target', async () => {
    for (const validatorCache of [true, false]) {
      const { logger, entries } = recordingLogger();
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('POST', '/empty', (ctx) => ctx.send('ok'), {
            validator: validator({ json: () => undefined }),
            validatorCache,
          }),
        );
      }, logger);

      expect((await app.fetch('/empty', json({ anything: true }))).status).toBe(200);
      expect(entries.filter((entry) => entry.level === 'warn').map((entry) => entry.message)).toEqual([
        expect.stringContaining("POST /empty target 'json'"),
      ]);
      await stopAdapters();
    }
  });

  it('fails the start when a cached factory throws, naming the route and target', async () => {
    await expect(
      startAdapter((adapter) => {
        adapter.registerRoute(
          route('POST', '/broken', (ctx) => ctx.send('ok'), {
            validator: validator({
              json: () => {
                throw new Error('factory exploded');
              },
            }),
          }),
        );
      }),
    ).rejects.toThrow("POST /broken target 'json': factory exploded");
  });

  it('refuses a schema that is not a TypeBox schema: at start when cached, as a 500 per request otherwise', async () => {
    const notTypeBox = () => ({ '~standard': { version: 1, vendor: 'x', validate: (value: unknown) => ({ value }) } });

    await expect(
      startAdapter((adapter) => {
        adapter.registerRoute(
          route('POST', '/foreign', (ctx) => ctx.send('ok'), { validator: validator({ json: notTypeBox }) }),
        );
      }),
    ).rejects.toThrow("POST /foreign target 'json'");

    const { logger, entries } = recordingLogger();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('POST', '/foreign', (ctx) => ctx.send('ok'), {
          validator: validator({ json: notTypeBox }),
          validatorCache: false,
        }),
      );
    }, logger);

    expect((await app.fetch('/foreign', json({}))).status).toBe(500);
    expect(String(entries.find((entry) => entry.level === 'error')?.meta?.error?.message)).toContain(
      "POST /foreign target 'json'",
    );
  });
});

describe('legacy validator declarations Elysia cannot carry', () => {
  it('refuses a route that declares both a json and a form validator: Elysia validates one body per route', async () => {
    await expect(
      startAdapter((adapter) => {
        adapter.registerRoute(
          route('POST', '/both', (ctx) => ctx.send('ok'), {
            validator: validator({ json: () => t.Object({}), form: () => t.Object({}) }),
          }),
        );
      }),
    ).rejects.toThrow('POST /both declares both a json and a form validator');
  });

  it('refuses a json or form validator on a GET or HEAD route, where Elysia never validates a body', async () => {
    for (const [method, key] of [
      ['GET', 'json'],
      ['HEAD', 'form'],
    ] as const) {
      await expect(
        startAdapter((adapter) => {
          adapter.registerRoute(
            route(method, '/body-on-get', (ctx) => ctx.send('ok'), {
              validator: validator({ [key]: () => t.Object({ name: t.String() }) }),
              validatorCache: false,
            }),
          );
        }),
      ).rejects.toThrow(`${method} /body-on-get declares a ${key} validator`);
    }
  });

  it('validates a json validator against whatever body Elysia parsed, whatever its media type', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('POST', '/any-media', async (ctx) => ctx.send(await ctx.getBody()), {
          validator: validator({ json: () => t.Object({ name: t.String() }) }),
        }),
      );
    });
    const response = await app.fetch('/any-media', { method: 'POST', headers: FORM_HEADERS, body: 'name=ada' });

    expect([response.status, await response.json()]).toEqual([200, { name: 'ada' }]);
  });
});
