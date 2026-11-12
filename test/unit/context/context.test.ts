import { afterEach, describe, expect, it } from 'bun:test';
import { signCookie } from 'elysia/utils';
import type { ElysiaContextWrapper } from '../../../lib/ElysiaContextWrapper';
import { route, startAdapter, stopAdapters } from '../support/adapter';

afterEach(stopAdapters);

const CONTEXT_KEYS = ['body', 'query', 'headers', 'cookie', 'params', 'route', 'server'] as const;

const definedKeys = (context: Record<string, unknown>) =>
  Object.fromEntries(CONTEXT_KEYS.map((key) => [key, context[key] !== undefined]));

const json = (value: unknown) => Response.json(value);

describe('ElysiaContextWrapper on a listening adapter', () => {
  it("Elysia's static analysis hands the handler glue every context property", async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('POST', '/seen/:id', (ctx: ElysiaContextWrapper) =>
          json(definedKeys(ctx.context as unknown as Record<string, unknown>)),
        ),
      );
    });
    const init = { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'a=1' }, body: '{}' };

    expect(await (await app.fetch('/seen/1?q=1', init)).json()).toEqual(
      Object.fromEntries(CONTEXT_KEYS.map((key) => [key, true])),
    );
  });

  it('getParam answers what Elysia delivers for encoded values (B27)', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/p/:id', (ctx) => json({ id: ctx.getParam('id') })));
    });
    const read = async (raw: string) => ((await (await app.fetch(`/p/${raw}`)).json()) as { id: string }).id;

    expect(await read('caf%C3%A9%20x')).toBe('café x');
    expect(await read('%2541')).toBe('%41');
    expect(await read('a%2Fb')).toBe('a%2Fb');
    expect(await read('%zz')).toBe('�');
    expect(await read('a%00b')).toBe('a\u0000b');
  });

  it('reads the body twice as the same value and the raw bytes after Elysia parsed JSON', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('POST', '/twice', async (ctx) => {
          const first = await ctx.getBody();
          const second = await ctx.getBody();
          const bytes = new TextDecoder().decode(await ctx.getArrayBuffer());

          return json({ same: first === second, first, bytes });
        }),
      );
    });
    const response = await app.fetch('/twice', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a": 1}',
    });

    expect(await response.json()).toEqual({ same: true, first: { a: 1 }, bytes: '{"a": 1}' });
  });

  it("getBlob carries the request's content type, which a served Request's own blob() leaves empty", async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('POST', '/blob', async (ctx) => {
          const blob = await ctx.getBlob();

          return json({ type: blob.type, text: await blob.text() });
        }),
      );
    });
    const response = await app.fetch('/blob', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'hello',
    });

    expect(await response.json()).toEqual({ type: 'text/plain;charset=utf-8', text: 'hello' });
  });

  it("reads Elysia's context.query, so a repeated query key keeps only its last value (B31)", async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/q', async (ctx) =>
          json({
            all: await ctx.getQueryAll('color'),
            every: ctx.getAllQueries(),
            one: await ctx.getQuery('color'),
            missing: await ctx.getQueryAll('nope'),
          }),
        ),
      );
    });

    expect(await (await app.fetch('/q?name=ada&color=red&color=blue&tags=a,b&sp=a+b&blank=')).json()).toEqual({
      all: ['blue'],
      every: { name: 'ada', color: 'blue', tags: 'a,b', sp: 'a b', blank: '' },
      one: 'blue',
      missing: [],
    });
    expect(await (await app.fetch('/q')).json()).toEqual({ all: [], every: {}, missing: [] });
  });

  it('returns a query value that starts with [ as its raw string, never split or truncated', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/q', async (ctx) =>
          json({ one: await ctx.getQuery('q'), all: await ctx.getQueryAll('q'), every: ctx.getAllQueries() }),
        ),
      );
    });
    const read = async (query: string) => (await app.fetch(`/q?${query}`)).json();

    expect(await read('q=[abc')).toEqual({ one: '[abc', all: ['[abc'], every: { q: '[abc' } });
    expect(await read('q=[1,2]')).toEqual({ one: '[1,2]', all: ['[1,2]'], every: { q: '[1,2]' } });
    expect(await read('q=%5Bdraft%5D')).toEqual({ one: '[draft]', all: ['[draft]'], every: { q: '[draft]' } });
  });

  it('reads a JSON-looking cookie as the re-serialised value the jar parsed, not its original text (B33); round-trips a signed cookie', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/c', async (ctx) => json({ value: await ctx.getCookie('data') })));
      adapter.registerRoute(
        route('GET', '/signed', async (ctx) => json({ value: await ctx.getCookie('s', 'secret') })),
      );
      adapter.registerRoute(
        route('GET', '/sign', async (ctx) => {
          await ctx.setCookie('s', 'payload', { secret: 'secret' });

          return json({ ok: true });
        }),
      );
    });
    const cookie = (value: string) => ({ headers: { cookie: value } });

    const read = async (raw: string) =>
      ((await (await app.fetch('/c', cookie(`data=${encodeURIComponent(raw)}`))).json()) as { value: string }).value;

    expect(await read('{"x":1}')).toBe('{"x":1}');
    expect(await read('{"x": 1}')).toBe('{"x":1}');
    expect(await read('{"x":1.50}')).toBe('{"x":1.5}');
    expect(await read('[1, 2]')).toBe('[1,2]');
    expect(await read('{"n":12345678901234567890}')).toBe('{"n":12345678901234567000}');

    const setCookie = (await app.fetch('/sign')).headers.get('set-cookie') ?? '';
    const signed = setCookie.split(';')[0].slice('s='.length);

    expect(decodeURIComponent(signed)).toBe(await signCookie('payload', 'secret'));
    expect(await (await app.fetch('/signed', cookie(`s=${signed}`))).json()).toEqual({ value: 'payload' });
    expect(await (await app.fetch('/signed', cookie(`s=${signed.replace('payload', 'payloaX')}`))).json()).toEqual({
      value: false,
    });
  });

  it('signs with a UTF-8 BufferSource secret as with its text, and refuses a secret that is not UTF-8', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/sign/:kind', async (ctx) => {
          const secrets: Record<string, BufferSource> = {
            utf8: new TextEncoder().encode('secret'),
            a: new Uint8Array([0x80, 1]),
            b: new Uint8Array([0xff, 1]),
          };

          try {
            await ctx.setCookie('s', 'payload', { secret: secrets[ctx.getParam('kind')] });
          } catch (error) {
            return json({ error: (error as Error).message });
          }

          return json({ ok: true });
        }),
      );
      adapter.registerRoute(
        route('GET', '/read', async (ctx) => {
          try {
            return json({ value: await ctx.getCookie('s', new Uint8Array([0x80, 1])) });
          } catch (error) {
            return json({ error: (error as Error).message });
          }
        }),
      );
    });
    const utf8 = (await app.fetch('/sign/utf8')).headers.get('set-cookie') ?? '';

    expect(decodeURIComponent(utf8.split(';')[0].slice('s='.length))).toBe(await signCookie('payload', 'secret'));

    for (const kind of ['a', 'b']) {
      expect(await (await app.fetch(`/sign/${kind}`)).json()).toEqual({
        error: expect.stringContaining('not valid UTF-8'),
      });
    }

    const forged = await signCookie('payload', new TextDecoder().decode(new Uint8Array([0xff, 1])));

    expect(await (await app.fetch('/read', { headers: { cookie: `s=${encodeURIComponent(forged)}` } })).json()).toEqual(
      { error: expect.stringContaining('not valid UTF-8') },
    );
  });

  it("appends jar cookies after a returned Response's own Set-Cookie (B25)", async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/both', async (ctx) => {
          await ctx.setCookie('jar', 'j');

          return new Response('ok', { headers: { 'set-cookie': 'own=1' } });
        }),
      );
    });
    const response = await app.fetch('/both');

    expect(response.headers.getSetCookie()).toEqual(['own=1', 'jar=j; Path=/']);
  });

  it('send sets an explicit content type; a bare Response loses its inferred one once a cookie was read (B25)', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/send', (ctx) => ctx.send('text')));
      adapter.registerRoute(
        route('GET', '/bare', async (ctx) => {
          await ctx.getCookie('any');

          return new Response('text');
        }),
      );
    });

    expect((await app.fetch('/send')).headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect((await app.fetch('/bare')).headers.get('content-type')).toBe('application/octet-stream');
  });

  it("stages response headers; the Response's own value wins over a staged one", async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/staged', (ctx) => {
          ctx.setResponseHeader!('x-staged', 'one');
          ctx.appendResponseHeader!('x-staged', 'two');
          ctx.setResponseHeader!('x-both', 'staged');

          return ctx.send({ ok: true }, { headers: { 'x-both': 'response' } });
        }),
      );
    });
    const response = await app.fetch('/staged');

    expect(response.headers.get('x-staged')).toBe('one, two');
    expect(response.headers.get('x-both')).toBe('response');
  });

  it('answers an empty 200 for a handler that returns nothing', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/nothing', () => undefined));
    });
    const response = await app.fetch('/nothing');

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('');
  });

  it('reads the request headers as a lower-cased map and answers a redirect', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/h', (ctx) => json(ctx.headers)));
      adapter.registerRoute(route('GET', '/go', (ctx) => ctx.redirect('/h') as unknown as Response));
    });

    expect(((await (await app.fetch('/h', { headers: { 'X-Mixed': 'v' } })).json()) as any)['x-mixed']).toBe('v');

    const redirect = await app.fetch('/go', { redirect: 'manual' });

    expect(redirect.status).toBe(302);
    expect(redirect.headers.get('location')).toBe('/h');
  });
});
