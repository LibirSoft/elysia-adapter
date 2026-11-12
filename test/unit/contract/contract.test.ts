import { afterEach, describe, expect, it } from 'bun:test';
import { ASENA_CONTEXT_CONTRACT, type RequestSchemas } from '@asenajs/asena/adapter';
import { t } from 'elysia';
import { defineContext } from '../../../lib/defineContext';
import { recordingLogger, route, startAdapter, stopAdapters } from '../support/adapter';
import { failing, object, probe, schema } from './schemas';

afterEach(stopAdapters);

const JSON_HEADERS = { 'content-type': 'application/json' };

function contractRoute(method: string, path: string, schemas: RequestSchemas, handler = okHandler) {
  const Context = defineContext(schemas as never);

  return route(method, path, handler, {
    contextClass: Context as never,
    contextContract: Context[ASENA_CONTEXT_CONTRACT],
  });
}

const okHandler = (ctx: any) => ctx.send({ input: ctx.input });

describe('route context contracts on Elysia schemas', () => {
  it('fills ctx.input from the values Elysia validated, calling each schema once', async () => {
    const seen = probe();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        contractRoute('POST', '/c/:id', {
          body: object('body', ['name'], seen),
          query: object('query', ['tag'], seen),
          params: object('params', ['id'], seen),
          headers: object('headers', ['x-suite'], seen),
        }),
      );
    });
    const response = await app.fetch('/c/7?tag=a', {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-suite': 'yes' },
      body: JSON.stringify({ name: 'ada', extra: 1 }),
    });

    expect(await response.json()).toEqual({
      input: { body: { name: 'ada' }, query: { tag: 'a' }, params: { id: '7' }, headers: { 'x-suite': 'yes' } },
    });
    expect(seen.calls).toBe(4);
  });

  it('validates headers -> params -> query -> body, so the first failing target is the earliest in that order (B35)', async () => {
    const seen = probe();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        contractRoute('POST', '/order/:id', {
          body: failing('body', [{ message: 'body bad', path: [] }], seen),
          headers: failing('headers', [{ message: 'headers bad', path: [] }], seen),
        }),
      );
    });
    const response = await app.fetch('/order/1', { method: 'POST', headers: JSON_HEADERS, body: '{}' });

    expect(response.status).toBe(400);
    expect(((await response.json()) as { target: string }).target).toBe('headers');
    expect(seen.order).toEqual(['headers']);
  });

  it('keeps every issue with its raw path: nested, a numeric index, a key containing a dot', async () => {
    const seen = probe();
    const issues = [
      { message: 'nested', path: ['a', 'b'] },
      { message: 'index', path: ['list', 0] },
      { message: 'dotted', path: ['x.y'] },
      { message: 'object segment', path: [{ key: 'k' }] },
    ];
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(contractRoute('POST', '/issues', { body: failing('body', issues, seen) }));
    });
    const response = await app.fetch('/issues', { method: 'POST', headers: JSON_HEADERS, body: '{}' });

    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({
      error: 'Validation failed',
      target: 'body',
      issues: [
        { message: 'nested', path: ['a', 'b'] },
        { message: 'index', path: ['list', 0] },
        { message: 'dotted', path: ['x.y'] },
        { message: 'object segment', path: ['k'] },
      ],
    });
    expect(seen.calls).toBe(1);
  });

  it('hands an error thrown by a schema to onError unchanged', async () => {
    const thrown = new Error('validator exploded');
    let received: unknown;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        contractRoute('POST', '/throws', {
          body: schema(
            'body',
            () => {
              throw thrown;
            },
            probe(),
          ),
        }),
      );
      adapter.onError((error) => {
        received = error;

        return new Response('handled', { status: 520 });
      });
    });

    expect((await app.fetch('/throws', { method: 'POST', headers: JSON_HEADERS, body: '{}' })).status).toBe(520);
    expect(received).toBe(thrown);
  });

  it('applies the contract body rules: 415 for a non-JSON body, +json parsed, an empty body is undefined input', async () => {
    const seen = probe();
    const optional = schema('body', (value) => ({ value }), seen);
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        contractRoute('POST', '/body', { body: optional }, (ctx: any) =>
          ctx.send({ has: 'body' in ctx.input, body: ctx.input.body ?? null }),
        ),
      );
      adapter.registerRoute(contractRoute('POST', '/form', { form: object('form', ['f'], probe()) }));
    });
    const post = (path: string, init: RequestInit) => app.fetch(path, { method: 'POST', ...init });

    expect((await post('/body', { headers: { 'content-type': 'text/plain' }, body: 'x' })).status).toBe(415);
    expect(
      await (await post('/body', { headers: { 'content-type': 'application/vnd.api+json' }, body: '{"a":1}' })).json(),
    ).toEqual({ has: true, body: { a: 1 } });
    expect(await (await post('/body', { headers: JSON_HEADERS })).json()).toEqual({ has: true, body: null });
    expect((await post('/form', { headers: JSON_HEADERS, body: '{"f":"1"}' })).status).toBe(415);

    const form = await post('/form', {
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'f=ok',
    });

    expect(await form.json()).toEqual({ input: { form: { f: 'ok' } } });
  });

  it('answers 415 for a non-empty body Elysia left unparsed: no content type, or a media type it does not parse', async () => {
    const seen = probe();
    const passThrough = schema('body', (value) => ({ value }), seen);
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(contractRoute('POST', '/body', { body: passThrough }));
    });
    const post = (init: RequestInit) => app.fetch('/body', { method: 'POST', ...init });

    expect((await post({ body: new Blob(['{"a":1}']) })).status).toBe(415);
    expect((await post({ headers: { 'content-type': 'application/xml' }, body: '<a/>' })).status).toBe(415);
    expect((await post({ headers: { 'content-type': 'application/xml' } })).status).toBe(200);
    expect(seen.calls).toBe(1);
  });

  it('fails a GET or HEAD request whose route declares a body or form contract, which Elysia would skip', async () => {
    const seen = probe();
    const { logger, entries } = recordingLogger();
    let handled = 0;
    const handler = (ctx: any) => {
      handled++;

      return ctx.send({ input: ctx.input });
    };
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(contractRoute('GET', '/get-body', { body: object('body', ['name'], seen) }, handler));
      adapter.registerRoute(contractRoute('HEAD', '/head-body', { body: object('body', ['name'], seen) }, handler));
      adapter.registerRoute(contractRoute('GET', '/get-form', { form: object('form', ['name'], seen) }, handler));
    }, logger);

    expect((await app.fetch('/get-body')).status).toBe(500);
    expect((await app.fetch('/head-body', { method: 'HEAD' })).status).toBe(500);
    expect(
      (await app.fetch('/get-form', { headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status,
    ).toBe(500);
    expect(handled).toBe(0);
    expect(seen.calls).toBe(0);
    expect(String(entries.find((entry) => entry.level === 'error')?.meta?.error?.message)).toContain(
      'Elysia does not validate a request body on GET or HEAD',
    );
  });

  it('on a route with a query contract, reads the query as Elysia’s Standard Schema parser shaped it (B35)', async () => {
    const read = async (ctx: any) =>
      ctx.send({ one: await ctx.getQuery('q'), every: await ctx.getQueryAll('q'), all: ctx.getAllQueries() });
    const text = schema(
      'query',
      (value) =>
        typeof (value as { q?: unknown }).q === 'string'
          ? { value }
          : { issues: [{ message: 'q must be a string', path: ['q'] }] },
      probe(),
    );
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        contractRoute('GET', '/any', { query: schema('query', (value) => ({ value }), probe()) }, read),
      );
      adapter.registerRoute(contractRoute('GET', '/string', { query: text }));
      adapter.registerRoute(route('GET', '/plain', read));
    });

    expect(await (await app.fetch('/plain?q=a,b')).json()).toEqual({ one: 'a,b', every: ['a,b'], all: { q: 'a,b' } });
    expect(await (await app.fetch('/any?q=a,b')).json()).toEqual({
      one: 'b',
      every: ['a', 'b'],
      all: { q: ['a', 'b'] },
    });
    expect(await (await app.fetch('/any?q=x&q=y')).json()).toEqual({
      one: 'y',
      every: ['x', 'y'],
      all: { q: ['x', 'y'] },
    });
    expect((await app.fetch('/string?q=a,b')).status).toBe(400);
    expect((await app.fetch(`/string?q=${encodeURIComponent('[1]')}`)).status).toBe(400);
    expect((await app.fetch('/string?q=ab')).status).toBe(200);
  });

  it('gives getBody() and getParseBody() the validated output, not the raw body', async () => {
    const read = async (ctx: any) => ctx.send({ body: await ctx.getBody(), form: await ctx.getParseBody() });
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(contractRoute('POST', '/json', { body: object('body', ['name'], probe()) }, read));
      adapter.registerRoute(contractRoute('POST', '/form', { form: object('form', ['name'], probe()) }, read));
    });
    const json = await app.fetch('/json', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ name: 'ada', ownerId: 'attacker' }),
    });
    const form = await app.fetch('/form', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'name=ada&ownerId=attacker',
    });

    expect(((await json.json()) as { body: unknown }).body).toEqual({ name: 'ada' });
    expect(((await form.json()) as { form: unknown }).form).toEqual({ name: 'ada' });
  });

  it('names the form target when a form contract fails', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(contractRoute('POST', '/form', { form: object('form', ['f'], probe()) }));
    });
    const response = await app.fetch('/form', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'g=1',
    });

    expect(response.status).toBe(400);
    expect(((await response.json()) as { target: string }).target).toBe('form');
  });

  it('rejects a TypeBox schema in Context.define with core’s Standard Schema message (B36)', () => {
    expect(() => defineContext({ body: t.Object({ name: t.String() }) } as never)).toThrow(
      "Context input 'body' must implement Standard Schema v1",
    );
  });

  it('rejects at registration a contract that does not match its class', async () => {
    const First = defineContext({ query: object('q', ['q'], probe()) } as never);
    const Second = defineContext({ query: object('q', ['q'], probe()) } as never);

    await expect(
      startAdapter((adapter) => {
        adapter.registerRoute(
          route('GET', '/x', okHandler, {
            contextClass: First as never,
            contextContract: Second[ASENA_CONTEXT_CONTRACT],
          }),
        );
      }),
    ).rejects.toThrow('contextContract must match contextClass');
  });
});
