import { afterEach, describe, expect, it } from 'bun:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Elysia, status } from 'elysia';
import { listen, stopAll, urlOf } from './helpers';

afterEach(stopAll);

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('Elysia 1.4.32 hooks the middleware bridge stands on', () => {
  it('[B22] derive returning status(code, response) ends the request with that response; afterHandle is skipped, afterResponse runs', async () => {
    const ran: string[] = [];
    const app = listen(
      new Elysia()
        .derive(() => status(299 as never, new Response('short', { status: 299, headers: { 'x-own': '1' } })) as never)
        .onAfterHandle(() => {
          ran.push('afterHandle');
        })
        .onAfterResponse(() => {
          ran.push('afterResponse');
        })
        .get('/x', () => {
          ran.push('handler');

          return 'handler';
        }),
    );
    const response = await fetch(urlOf(app, '/x'));

    await settle();

    expect([response.status, response.headers.get('x-own'), await response.text()]).toEqual([299, '1', 'short']);
    expect(ran).toEqual(['afterResponse']);
  });

  it('[B40] AsyncLocalStorage.snapshot() carries the store of an enclosing run into a later callback', async () => {
    const storage = new AsyncLocalStorage<string>();
    let snapshot!: <R>(fn: () => R) => R;

    await storage.run('outer', async () => {
      await Promise.resolve();
      snapshot = AsyncLocalStorage.snapshot();
    });

    expect(storage.getStore()).toBeUndefined();
    expect(snapshot(() => storage.getStore())).toBe('outer');
  });

  it('[B41] a root hook with as: global reaches routes of plugins used later; plugin hooks stay local', async () => {
    const seen: string[] = [];
    const app = listen(
      new Elysia()
        .derive({ as: 'global' }, ({ path }) => {
          seen.push(`global:${path}`);

          return {};
        })
        .use(
          new Elysia()
            .derive(({ path }) => {
              seen.push(`local:${path}`);

              return {};
            })
            .get('/a', () => 'a'),
        )
        .use(new Elysia().get('/b', () => 'b')),
    );

    await fetch(urlOf(app, '/a'));
    await fetch(urlOf(app, '/b'));

    expect(seen).toEqual(['global:/a', 'local:/a', 'global:/b']);
  });

  it('[B21] afterHandle sees the handler value; a value it returns replaces the response', async () => {
    let seen: unknown;
    const app = listen(
      new Elysia()
        .onAfterHandle(({ responseValue }) => {
          seen = responseValue;

          return new Response('replaced', { status: 201 });
        })
        .get('/x', () => 'original'),
    );
    const response = await fetch(urlOf(app, '/x'));

    expect([seen, response.status, await response.text()]).toEqual(['original', 201, 'replaced']);
  });
});
