import { afterEach, describe, expect, it } from 'bun:test';
import { Elysia, status } from 'elysia';
import { listen, stopAll, urlOf } from './helpers';

afterEach(stopAll);

describe('Elysia 1.4.32 thrown values', () => {
  it('[B7] every thrown non-nullish value reaches onError unchanged, from a handler and from derive', async () => {
    const thrownResponse = new Response('r', { status: 299 });
    const thrownStatus = status(418, 'teapot');
    const values: Record<string, unknown> = {
      response: thrownResponse,
      status: thrownStatus,
      string: 'text',
      number: 42,
      object: { a: 1 },
      error: new Error('e'),
    };
    const seen: unknown[] = [];
    const app = new Elysia().onError(({ error }) => {
      seen.push(error);

      return new Response('hook');
    });

    for (const [name, value] of Object.entries(values)) {
      app.get(`/h/${name}`, () => {
        throw value;
      });
      app.use(
        new Elysia()
          .derive(() => {
            throw value;
          })
          .get(`/d/${name}`, () => 'never'),
      );
    }

    listen(app);

    for (const where of ['h', 'd']) {
      seen.length = 0;

      for (const name of Object.keys(values)) await fetch(urlOf(app, `/${where}/${name}`));

      expect(seen).toEqual(Object.values(values));
      expect(seen[0]).toBe(thrownResponse);
      expect(seen[1]).toBe(thrownStatus);
    }
  });

  it('[B24] Elysia sets set.status from a thrown status-carrying value before onError runs', async () => {
    let before: unknown;
    const app = listen(
      new Elysia()
        .onError(({ set }) => {
          before = set.status;

          return new Response('hook');
        })
        .get('/x', () => {
          throw Object.assign(new Error('s'), { status: 409 });
        }),
    );

    await fetch(urlOf(app, '/x'));

    expect(before).toBe(409);
  });
});
