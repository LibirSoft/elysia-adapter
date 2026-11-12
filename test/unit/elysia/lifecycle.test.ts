import { afterEach, describe, expect, it } from 'bun:test';
import { Elysia } from 'elysia';
import { listen, stopAll, urlOf } from './helpers';

afterEach(stopAll);

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('Elysia 1.4.32 lifecycle', () => {
  it('[B21] hooks run onRequest -> parse -> transform -> derive -> beforeHandle -> resolve -> handler -> afterHandle -> mapResponse -> afterResponse', async () => {
    const order: string[] = [];
    const seenInOnRequest: Record<string, unknown> = {};
    const app = listen(
      new Elysia()
        .onRequest((context) => {
          order.push('onRequest');
          seenInOnRequest.route = (context as Record<string, unknown>).route;
          seenInOnRequest.cookie = (context as Record<string, unknown>).cookie;
          seenInOnRequest.body = (context as Record<string, unknown>).body;
        })
        .onParse(() => {
          order.push('parse');
        })
        .onTransform(() => {
          order.push('transform');
        })
        .derive(() => {
          order.push('derive');

          return {};
        })
        .onBeforeHandle(() => {
          order.push('beforeHandle');
        })
        .resolve(() => {
          order.push('resolve');

          return {};
        })
        .onAfterHandle(() => {
          order.push('afterHandle');
        })
        .mapResponse(() => {
          order.push('mapResponse');
        })
        .onAfterResponse(() => {
          order.push('afterResponse');
        })
        .post('/x', ({ body }) => {
          order.push('handler');

          return body;
        }),
    );

    await fetch(urlOf(app, '/x'), { method: 'POST', body: 'hi', headers: { 'content-type': 'text/plain' } });
    await settle();

    expect(order).toEqual([
      'onRequest',
      'parse',
      'transform',
      'derive',
      'beforeHandle',
      'resolve',
      'handler',
      'afterHandle',
      'mapResponse',
      'afterResponse',
    ]);
    expect(seenInOnRequest).toEqual({ route: undefined, cookie: undefined, body: undefined });
  });

  it('[B23] an unmatched path runs onRequest -> onError(NOT_FOUND) -> afterResponse, with no jar, params or route', async () => {
    const order: string[] = [];
    const seen: Record<string, unknown> = {};
    const app = listen(
      new Elysia()
        .onRequest(() => {
          order.push('onRequest');
        })
        .derive({ as: 'global' }, () => {
          order.push('derive');

          return {};
        })
        .onBeforeHandle({ as: 'global' }, () => {
          order.push('beforeHandle');
        })
        .onAfterHandle({ as: 'global' }, () => {
          order.push('afterHandle');
        })
        .mapResponse({ as: 'global' }, () => {
          order.push('mapResponse');
        })
        .onError((context) => {
          order.push(`onError:${String(context.code)}`);
          seen.cookie = (context as Record<string, unknown>).cookie;
          seen.params = (context as Record<string, unknown>).params;
          seen.route = (context as Record<string, unknown>).route;
          seen.path = context.path;

          return new Response('missing', { status: 404 });
        })
        .onAfterResponse({ as: 'global' }, () => {
          order.push('afterResponse');
        })
        .get('/known', () => 'known'),
    );

    const response = await fetch(urlOf(app, '/unknown?q=1'));

    await settle();

    expect(response.status).toBe(404);
    expect(order).toEqual(['onRequest', 'onError:NOT_FOUND', 'afterResponse']);
    expect(seen).toEqual({ cookie: undefined, params: undefined, route: undefined, path: '/unknown' });
  });

  it('[B24] a 200 Response returned from onError for a thrown error comes out as 500 unless set.status is updated', async () => {
    const app = listen(
      new Elysia()
        .onError(({ path, set }) => {
          const response = new Response('handled', { status: 200, headers: { 'x-handled': '1' } });

          if (path === '/with-status') set.status = response.status;

          return response;
        })
        .get('/plain', () => {
          throw new Error('boom');
        })
        .get('/with-status', () => {
          throw new Error('boom');
        }),
    );

    const plain = await fetch(urlOf(app, '/plain'));
    const withStatus = await fetch(urlOf(app, '/with-status'));

    expect(plain.status).toBe(500);
    expect(withStatus.status).toBe(200);
    expect(withStatus.headers.get('x-handled')).toBe('1');
    expect(await withStatus.text()).toBe('handled');
  });

  it('[B25] a returned Response is rebuilt once set.headers or the cookie jar is involved; jar cookies are appended to its own', async () => {
    const app = listen(
      new Elysia()
        .get('/untouched', () => new Response('ok'))
        .get('/staged', ({ set }) => {
          set.headers['x-staged'] = 'staged';
          set.headers['x-both'] = 'staged';

          return new Response('ok', { headers: { 'x-both': 'response', 'content-type': 'text/plain' } });
        })
        .get('/cookie-read', ({ cookie }) => {
          void cookie.session.value;

          return new Response('ok');
        })
        .get('/cookie-dropped', ({ cookie }) => {
          cookie.jar.set({ value: 'jar' });

          return new Response('ok', { headers: { 'set-cookie': 'own=1' } });
        })
        .get('/cookie-appended', ({ cookie }) => {
          cookie.jar.set({ value: 'jar' });

          return new Response('ok');
        }),
    );

    const untouched = await fetch(urlOf(app, '/untouched'));
    const staged = await fetch(urlOf(app, '/staged'));
    const cookieRead = await fetch(urlOf(app, '/cookie-read'), { headers: { cookie: 'session=abc' } });
    const dropped = await fetch(urlOf(app, '/cookie-dropped'));
    const appended = await fetch(urlOf(app, '/cookie-appended'));

    expect(untouched.headers.get('content-type')).toBe('text/plain;charset=utf-8');
    expect(staged.headers.get('x-staged')).toBe('staged');
    expect(staged.headers.get('x-both')).toBe('response');
    expect(cookieRead.headers.get('content-type')).toBe('application/octet-stream');
    expect(dropped.headers.getSetCookie()).toEqual(['own=1', 'jar=jar; Path=/']);
    expect(appended.headers.getSetCookie()).toEqual(['jar=jar; Path=/']);
  });
});
