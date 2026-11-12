import { afterEach, describe, expect, it } from 'bun:test';
import { Elysia } from 'elysia';
import { listen, stopAll, urlOf } from './helpers';

afterEach(stopAll);

const CONTEXT_KEYS = ['query', 'headers', 'cookie', 'params', 'route', 'server'];

describe('Elysia 1.4.32 request input', () => {
  it('[B31] context.query keeps only the last value of a repeated key; empty and bare keys are ""', async () => {
    const app = listen(new Elysia().get('/q', ({ query }) => query));

    expect(await (await fetch(urlOf(app, '/q?color=red&color=blue&blank=&flag'))).json()).toEqual({
      color: 'blue',
      blank: '',
      flag: '',
    });
  });

  it('[B34] a whitespace-only JSON body is a ParseError before any handler runs', async () => {
    let handled = false;
    const app = listen(
      new Elysia()
        .onError(({ code }) => new Response(String(code), { status: 400 }))
        .post('/j', ({ body }) => {
          handled = true;

          return { body };
        }),
    );
    const response = await fetch(urlOf(app, '/j'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: ' \n\t ',
    });

    expect(await response.text()).toBe('PARSE');
    expect(handled).toBe(false);
  });

  it('[B34] a parse hook that returns nothing keeps the default parser; a clone it takes still reads the bytes', async () => {
    const app = listen(
      new Elysia()
        .onParse((context) => {
          (context as unknown as { kept: Request }).kept = context.request.clone();
        })
        .post('/p', async (context) => ({
          body: context.body,
          bytes: await (context as unknown as { kept: Request }).kept.text(),
        })),
    );
    const response = await fetch(urlOf(app, '/p'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a": 1}',
    });

    expect(await response.json()).toEqual({ body: { a: 1 }, bytes: '{"a": 1}' });
  });

  it('[B33] the cookie jar JSON-parses a value that looks like JSON; .remove() of an absent cookie writes nothing', async () => {
    const app = listen(
      new Elysia()
        .get('/read', ({ cookie }) => ({ type: typeof cookie.data.value, value: cookie.data.value }))
        .get('/remove', ({ cookie }) => {
          cookie.gone.remove();

          return 'ok';
        }),
    );
    const read = await fetch(urlOf(app, '/read'), {
      headers: { cookie: `data=${encodeURIComponent('{"x": 1}')}` },
    });

    expect(await read.json()).toEqual({ type: 'object', value: { x: 1 } });

    const big = await fetch(urlOf(app, '/read'), {
      headers: { cookie: `data=${encodeURIComponent('{"n":12345678901234567890}')}` },
    });

    expect(((await big.json()) as { value: { n: number } }).value.n).toBe(12345678901234567000);
    expect((await fetch(urlOf(app, '/remove'))).headers.get('set-cookie')).toBeNull();
  });

  it('[B21] static analysis leaves the context empty for a handler that reads it dynamically, full when it is passed on whole', async () => {
    const describe = (context: Record<string, unknown>) =>
      Object.fromEntries(CONTEXT_KEYS.map((key) => [key, context[key] !== undefined]));
    const passOn = (fn: (context: Record<string, unknown>) => unknown) => (context: never) => fn(context);
    const app = listen(
      new Elysia()
        .get('/dynamic/:id', (context) => {
          const record = context as unknown as Record<string, unknown>;

          return Object.fromEntries(CONTEXT_KEYS.map((key) => [key, record[key] !== undefined]));
        })
        .get('/passed/:id', passOn(describe)),
    );
    const all = (value: boolean) => Object.fromEntries(CONTEXT_KEYS.map((key) => [key, value]));
    const init = { headers: { cookie: 'a=1' } };

    expect(await (await fetch(urlOf(app, '/dynamic/1?x=1'), init)).json()).toEqual({ ...all(false), params: true });
    expect(await (await fetch(urlOf(app, '/passed/1?x=1'), init)).json()).toEqual(all(true));
  });

  it('[B23] the not-found context has query but no headers, cookie jar, params or route', async () => {
    let seen: Record<string, boolean> | undefined;
    const inspect = (context: Record<string, unknown>) => {
      seen = Object.fromEntries(CONTEXT_KEYS.map((key) => [key, context[key] !== undefined]));

      return new Response('nf', { status: 404 });
    };
    const app = listen(new Elysia().onError((context) => inspect(context as never)));

    await fetch(urlOf(app, '/missing?x=1'), { headers: { cookie: 'a=1' } });

    expect(seen).toEqual({
      query: true,
      headers: false,
      cookie: false,
      params: false,
      route: false,
      server: true,
    });
  });
});
