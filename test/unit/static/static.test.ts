import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import type { BaseStaticServeParams } from '@asenajs/asena/adapter';
import { AsyncLocalStorage } from 'node:async_hooks';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { middleware, recordingLogger, route, startAdapter, stopAdapters, type Started } from '../support/adapter';
import { type RawResponse, rawGet as rawGetPort } from '../support/rawGet';

let base: string;
let root: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'elysia-static-'));
  root = join(base, 'public');
  mkdirSync(join(root, 'sub'), { recursive: true });
  mkdirSync(join(base, 'public-private'));
  writeFileSync(join(root, 'hello.txt'), 'hello');
  writeFileSync(join(root, 'noext'), 'bare');
  writeFileSync(join(root, 'sub', 'file.txt'), 'nested');
  writeFileSync(join(root, 'sub%2Ffile.txt'), 'literal');
  writeFileSync(join(base, 'secret.txt'), 'SECRET');
  writeFileSync(join(base, 'public-private', 'credentials.txt'), 'CREDENTIALS');
  symlinkSync(join(base, 'secret.txt'), join(root, 'escape.txt'));
  symlinkSync(join(root, 'hello.txt'), join(root, 'alias.txt'));
  writeFileSync(join(root, 'locked.txt'), 'LOCKED');
  chmodSync(join(root, 'locked.txt'), 0o000);
});

afterAll(() => {
  chmodSync(join(root, 'locked.txt'), 0o644);
  rmSync(base, { recursive: true, force: true });
});

afterEach(stopAdapters);

interface Probe {
  found: string[];
  notFound: string[];
  rewrites: string[];
  handler: number;
  hookContexts: unknown[];
}

type Serve = BaseStaticServeParams<any, any>;

function serveParams(probe: Probe, overrides: Partial<Serve> = {}): Serve {
  return {
    extra: undefined,
    root,
    rewriteRequestPath: (path) => {
      probe.rewrites.push(path);

      return path.startsWith('/static') ? path.slice('/static'.length) : path;
    },
    onFound: {
      handler: (path, context) => {
        probe.found.push(path);
        probe.hookContexts.push(context);
      },
      override: false,
    },
    onNotFound: {
      handler: (path, context) => {
        probe.notFound.push(path);
        probe.hookContexts.push(context);
      },
      override: false,
    },
    ...overrides,
  };
}

function newProbe(): Probe {
  return { found: [], notFound: [], rewrites: [], handler: 0, hookContexts: [] };
}

async function startStatic(
  probe: Probe,
  overrides: Partial<Serve> = {},
  path = '/static/*',
  setup?: Parameters<typeof startAdapter>[0],
): Promise<Started> {
  return startAdapter(async (adapter) => {
    await setup?.(adapter);
    adapter.registerRoute(
      route(
        'GET',
        path,
        (context) => {
          probe.handler++;

          return context.send({ fellThrough: true });
        },
        { staticServe: serveParams(probe, overrides) },
      ),
    );
  });
}

function rawGet(app: Started, target: string): Promise<RawResponse> {
  return rawGetPort(Number(new URL(app.url('/')).port), target);
}

describe('static files', () => {
  it('serves a file with its content type and calls onFound once with its path inside the root', async () => {
    const probe = newProbe();
    const app = await startStatic(probe);

    const response = await app.fetch('/static/hello.txt');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toStartWith('text/plain');
    expect(await response.text()).toBe('hello');
    expect(probe.rewrites).toEqual(['/static/hello.txt']);
    expect(probe.found).toEqual([join(root, 'hello.txt')]);
    expect(probe.notFound).toEqual([]);
    expect(probe.handler).toBe(0);
  });

  it('serves a file with no extension as application/octet-stream', async () => {
    const app = await startStatic(newProbe());

    const response = await app.fetch('/static/noext');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(await response.text()).toBe('bare');
  });

  it('answers a missing file with the JSON 404, never Bun’s error page, and calls onNotFound once (B38)', async () => {
    const probe = newProbe();
    const app = await startStatic(probe);

    const response = await app.fetch('/static/missing.txt');

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toStartWith('application/json');
    expect(await response.json()).toEqual({ error: 'Not Found' });
    expect(probe.notFound).toEqual([join(root, 'missing.txt')]);
    expect(probe.found).toEqual([]);
    expect(probe.handler).toBe(0);
  });

  it('treats a directory as a miss', async () => {
    const probe = newProbe();
    const app = await startStatic(probe);

    for (const path of ['/static/sub', '/static/sub/', '/static/']) {
      const response = await app.fetch(path);

      expect([path, response.status]).toEqual([path, 404]);
    }

    expect(probe.found).toEqual([]);
    expect(probe.notFound).toHaveLength(3);
  });

  it('refuses a symlink that leaves the root with 403 and serves one that stays inside', async () => {
    const probe = newProbe();
    const app = await startStatic(probe);

    const escaping = await app.fetch('/static/escape.txt');
    const inside = await app.fetch('/static/alias.txt');

    expect(escaping.status).toBe(403);
    expect(await escaping.text()).not.toContain('SECRET');
    expect(inside.status).toBe(200);
    expect(await inside.text()).toBe('hello');
    expect(probe.found).toEqual([join(root, 'alias.txt')]);
  });

  it('refuses a rewriteRequestPath result outside the root with 403, a sibling directory sharing the prefix included', async () => {
    const probe = newProbe();
    const app = await startStatic(probe, { rewriteRequestPath: (path) => path.replace('/static/', '/../') });

    for (const path of ['/static/secret.txt', '/static/public-private/credentials.txt']) {
      const response = await app.fetch(path);
      const body = await response.text();

      expect([path, response.status]).toEqual([path, 403]);
      expect(body).not.toContain('SECRET');
      expect(body).not.toContain('CREDENTIALS');
    }

    expect(probe.found).toEqual([]);
    expect(probe.notFound).toEqual([]);
  });

  it('answers a malformed escape with 400 and an encoded traversal with 403', async () => {
    const probe = newProbe();
    const app = await startStatic(probe);
    const seen: [string, number][] = [];

    for (const target of ['/static/%zz.txt', '/static/100%.txt', '/static/%e0%a4%a.txt', '/static/..%2fsecret.txt']) {
      seen.push([target, (await rawGet(app, target)).status]);
    }

    expect(seen).toEqual([
      ['/static/%zz.txt', 400],
      ['/static/100%.txt', 400],
      ['/static/%e0%a4%a.txt', 400],
      ['/static/..%2fsecret.txt', 403],
    ]);
    expect(probe.handler).toBe(0);
  });

  it('decodes the path exactly once', async () => {
    const probe = newProbe();
    const app = await startStatic(probe);

    const once = await rawGet(app, '/static/sub%2Ffile.txt');
    const twice = await rawGet(app, '/static/sub%252Ffile.txt');
    const unicode = await rawGet(app, '/static/caf%C3%A9.txt');

    expect([once.status, once.body]).toEqual([200, 'nested']);
    expect([twice.status, twice.body]).toEqual([200, 'literal']);
    expect(unicode.status).toBe(404);
    expect(probe.rewrites).toEqual(['/static/sub/file.txt', '/static/sub%2Ffile.txt', '/static/café.txt']);
  });

  it('answers a path that decodes to a NUL byte as not found, through onNotFound', async () => {
    const probe = newProbe();
    const app = await startStatic(probe);

    for (const target of ['/static/a%00.txt', '/static/hello.txt%00']) {
      const response = await rawGet(app, target);

      expect([target, response.status, response.body]).toEqual([target, 404, '{"error":"Not Found"}']);
    }

    expect(probe.notFound).toHaveLength(2);
    expect(probe.found).toEqual([]);
  });

  it('maps the full request path under the root when the service has no rewriteRequestPath and no hooks', async () => {
    const app = await startStatic(newProbe(), {
      rewriteRequestPath: undefined,
      onFound: undefined,
      onNotFound: undefined,
    } as never);

    const nested = await app.fetch('/static/sub/file.txt');

    expect(nested.status).toBe(404);

    const flat = await startStatic(
      newProbe(),
      { rewriteRequestPath: undefined, onFound: undefined, onNotFound: undefined } as never,
      '/sub/*',
    );

    const served = await flat.fetch('/sub/file.txt');

    expect(served.status).toBe(200);
    expect(await served.text()).toBe('nested');
  });

  it('hands the wrapper to plain hooks and the raw Elysia context to @Override hooks', async () => {
    const probe = newProbe();
    const app = await startStatic(probe);

    await app.fetch('/static/hello.txt');
    await app.fetch('/static/missing.txt');

    expect(probe.hookContexts.map((context) => typeof (context as { send?: unknown }).send)).toEqual([
      'function',
      'function',
    ]);

    const raw = newProbe();
    const overriding = await startStatic(raw, {
      onFound: { handler: (_path, context) => void raw.hookContexts.push(context), override: true },
    });

    await overriding.fetch('/static/hello.txt');

    expect((raw.hookContexts[0] as { send?: unknown }).send).toBeUndefined();
    expect((raw.hookContexts[0] as { set?: unknown }).set).toBeDefined();
  });

  it('an @Override onNotFound hands the miss to the route handler; a found file still skips it', async () => {
    const probe = newProbe();
    const app = await startStatic(probe, {
      onNotFound: { handler: (path) => void probe.notFound.push(path), override: true },
    });

    const missing = await app.fetch('/static/missing.txt');

    expect(missing.status).toBe(200);
    expect(await missing.json()).toEqual({ fellThrough: true });
    expect(probe.notFound).toEqual([join(root, 'missing.txt')]);
    expect(probe.handler).toBe(1);

    const present = await app.fetch('/static/hello.txt');

    expect(await present.text()).toBe('hello');
    expect(probe.handler).toBe(1);
  });

  it('runs a global middleware once on a miss and lets it see the 404 after next()', async () => {
    const seen: [string, number | undefined][] = [];
    const app = await startStatic(newProbe(), {}, '/static/*', (adapter) => {
      adapter.use(
        middleware(async (context, next) => {
          await next();
          seen.push([context.routePattern ?? '', context.res?.status]);
        }),
      );
    });

    const response = await app.fetch('/static/missing.txt');

    expect(response.status).toBe(404);
    expect(seen).toEqual([['/static/*', 404]]);
  });

  it('refuses to start a static route without a root instead of serving the working directory', async () => {
    for (const missing of [undefined, '']) {
      const probe = newProbe();

      await expect(startStatic(probe, { root: missing as never }, '/*')).rejects.toThrow(
        'ElysiaAdapter: a static route needs a root',
      );
    }
  });

  it.skipIf(process.getuid?.() === 0)(
    'answers a file it cannot read with 403 through the error chain, never a reset or Bun’s page (B38)',
    async () => {
      const { logger, entries } = recordingLogger();
      const probe = newProbe();
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('GET', '/static/*', (context) => context.send('never'), { staticServe: serveParams(probe) }),
        );
      }, logger);

      const response = await rawGet(app, '/static/locked.txt');

      expect([response.status, response.body]).toEqual([403, 'Forbidden']);
      expect(entries.map((entry) => [entry.level, entry.message])).toEqual([['warn', 'ElysiaAdapter: request failed']]);
      expect(probe.found).toEqual([]);
    },
  );

  it('runs rewriteRequestPath, onFound and onNotFound inside the AsyncLocalStorage store entered around next()', async () => {
    const storage = new AsyncLocalStorage<string>();
    const stores: [string, string | undefined][] = [];
    const record = (hook: string): void => void stores.push([hook, storage.getStore()]);
    const app = await startStatic(
      newProbe(),
      {
        rewriteRequestPath: (path) => {
          record('rewrite');

          return path.slice('/static'.length);
        },
        onFound: { handler: () => record('found'), override: false },
        onNotFound: { handler: () => record('notFound'), override: false },
      },
      '/static/*',
      (adapter) => {
        adapter.use(middleware(async (_context, next) => void (await storage.run('S', next))));
      },
    );

    expect((await app.fetch('/static/hello.txt')).status).toBe(200);
    expect((await app.fetch('/static/missing.txt')).status).toBe(404);
    expect(stores).toEqual([
      ['rewrite', 'S'],
      ['found', 'S'],
      ['rewrite', 'S'],
      ['notFound', 'S'],
    ]);
  });

  it('a throwing rewriteRequestPath travels the error path', async () => {
    const { logger, entries } = recordingLogger();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/static/*', (context) => context.send('never'), {
          staticServe: serveParams(newProbe(), {
            rewriteRequestPath: () => {
              throw new Error('rewrite failed');
            },
          }),
        }),
      );
    }, logger);

    const response = await app.fetch('/static/hello.txt');

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal Server Error' });
    expect(entries.map((entry) => entry.level)).toEqual(['error']);
  });
});
