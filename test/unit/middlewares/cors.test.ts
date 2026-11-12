import { afterEach, describe, expect, it } from 'bun:test';
import type { AsenaContext, BaseMiddleware } from '@asenajs/asena/adapter';
import { CorsMiddleware, type CorsOptions } from '../../../lib/middlewares';
import { middleware, route, startAdapter, stopAdapters } from '../support/adapter';

afterEach(stopAdapters);

const CLIENT = 'http://client.test';
const OTHER = 'http://other.test';

function cors(options: CorsOptions = {}): BaseMiddleware {
  const instance = new CorsMiddleware(options);

  return middleware((context, next) => instance.handle(context, next));
}

const hello = (ctx: AsenaContext<any, any>) => ctx.send({ hello: true });
const reached = (ctx: AsenaContext<any, any>) => ctx.send({ reachedHandler: true });

async function routeApp(options: CorsOptions = {}, extra: BaseMiddleware[] = []) {
  const middlewares = [...extra, cors(options)];

  return startAdapter((adapter) => {
    adapter.registerRoute(route('GET', '/hello', hello, { middlewares }));
    adapter.registerRoute(route('OPTIONS', '/hello', reached, { middlewares }));
    adapter.registerRoute(
      route(
        'GET',
        '/boom',
        () => {
          throw new Error('boom');
        },
        { middlewares },
      ),
    );
  });
}

function preflight(method: string, extra: Record<string, string> = {}): RequestInit {
  return { method: 'OPTIONS', headers: { origin: CLIENT, 'access-control-request-method': method, ...extra } };
}

describe('CorsMiddleware', () => {
  it('leaves a request without Origin untouched', async () => {
    const app = await routeApp();
    const response = await app.fetch('/hello');

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('vary')).toBeNull();
  });

  it('answers a preflight with 204, the defaults and no body, without reaching the handler', async () => {
    const app = await routeApp();
    const response = await app.fetch('/hello', preflight('PUT', { 'access-control-request-headers': 'x-a, x-b' }));

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('access-control-allow-methods')).toBe('GET, HEAD, PUT, PATCH, POST, DELETE');
    expect(response.headers.get('access-control-allow-headers')).toBe('x-a, x-b');
    expect(response.headers.get('access-control-max-age')).toBeNull();
    expect(response.headers.get('access-control-allow-credentials')).toBeNull();
  });

  it('returns the configured methods, headers and max age on a preflight', async () => {
    const app = await routeApp({ methods: ['GET', 'PUT'], allowedHeaders: ['x-custom', 'x-other'], maxAge: 600 });
    const response = await app.fetch('/hello', preflight('PUT', { 'access-control-request-headers': 'x-anything' }));

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-methods')).toBe('GET, PUT');
    expect(response.headers.get('access-control-allow-headers')).toBe('x-custom, x-other');
    expect(response.headers.get('access-control-max-age')).toBe('600');
  });

  it('treats an OPTIONS without Access-Control-Request-Method as an actual request', async () => {
    const app = await routeApp();
    const response = await app.fetch('/hello', { method: 'OPTIONS', headers: { origin: CLIENT } });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reachedHandler: true });
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('access-control-allow-methods')).toBeNull();
  });

  it('adds Vary: Origin with an allow-list, for an allowed and for a refused origin', async () => {
    const app = await routeApp({ origin: [CLIENT] });
    const allowed = await app.fetch('/hello', { headers: { origin: CLIENT } });
    const refused = await app.fetch('/hello', { headers: { origin: OTHER } });

    expect(allowed.headers.get('access-control-allow-origin')).toBe(CLIENT);
    expect(allowed.headers.get('vary')).toBe('Origin');
    expect(refused.status).toBe(200);
    expect(refused.headers.get('access-control-allow-origin')).toBeNull();
    expect(refused.headers.get('vary')).toBe('Origin');
  });

  it('adds no Vary for the wildcard origin', async () => {
    const app = await routeApp({ origin: '*' });
    const response = await app.fetch('/hello', { headers: { origin: CLIENT } });

    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('vary')).toBeNull();
  });

  it('appends Origin to a Vary value an earlier middleware staged', async () => {
    const earlier = middleware(async (ctx, next) => {
      ctx.setResponseHeader('Vary', 'Accept-Encoding');
      await next();
    });
    const app = await routeApp({ origin: [CLIENT] }, [earlier]);
    const response = await app.fetch('/hello', { headers: { origin: CLIENT } });

    expect(response.headers.get('vary')).toBe('Accept-Encoding, Origin');
  });

  it('answers a refused preflight with 204 and no CORS headers', async () => {
    const app = await routeApp({ origin: [CLIENT] });
    const response = await app.fetch('/hello', {
      method: 'OPTIONS',
      headers: { origin: OTHER, 'access-control-request-method': 'GET' },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('access-control-allow-methods')).toBeNull();
    expect(response.headers.get('vary')).toBe('Origin');
  });

  it('keeps the literal * with credentials so the browser refuses it instead of trusting every origin', async () => {
    const app = await routeApp({ origin: '*', credentials: true });
    const response = await app.fetch('/hello', { headers: { origin: CLIENT } });

    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('access-control-allow-credentials')).toBe('true');
    expect(response.headers.get('vary')).toBeNull();
  });

  it('never reflects an arbitrary origin on a credentialed wildcard preflight', async () => {
    const app = await routeApp({ origin: '*', credentials: true });
    const response = await app.fetch('/hello', {
      method: 'OPTIONS',
      headers: { origin: 'http://evil.test', 'access-control-request-method': 'GET' },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('exposes the configured headers on an actual request', async () => {
    const app = await routeApp({ exposedHeaders: ['x-total', 'x-page'] });
    const response = await app.fetch('/hello', { headers: { origin: CLIENT } });

    expect(response.headers.get('access-control-expose-headers')).toBe('x-total, x-page');
  });

  it("keeps an earlier middleware's staged header on the preflight answer", async () => {
    const earlier = middleware(async (ctx, next) => {
      ctx.setResponseHeader('x-request-id', 'r-1');
      await next();
    });
    const app = await routeApp({}, [earlier]);
    const response = await app.fetch('/hello', preflight('GET'));

    expect(response.status).toBe(204);
    expect(response.headers.get('x-request-id')).toBe('r-1');
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('keeps the CORS headers on an error answer', async () => {
    const app = await routeApp();
    const response = await app.fetch('/boom', { headers: { origin: CLIENT } });

    expect(response.status).toBe(500);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('answers a preflight for a path with no route when it is global', async () => {
    const app = await startAdapter((adapter) => {
      adapter.use(cors({ origin: [CLIENT] }));
      adapter.registerRoute(route('GET', '/items', hello));
    });

    for (const path of ['/items', '/nowhere']) {
      const response = await app.fetch(path, preflight('GET'));

      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-allow-origin')).toBe(CLIENT);
      expect(response.headers.get('access-control-allow-methods')).toContain('GET');
      expect(response.headers.get('vary')).toBe('Origin');
    }

    const missing = await app.fetch('/nowhere', { headers: { origin: CLIENT } });

    expect(missing.status).toBe(404);
    expect(missing.headers.get('access-control-allow-origin')).toBe(CLIENT);
  });
});
