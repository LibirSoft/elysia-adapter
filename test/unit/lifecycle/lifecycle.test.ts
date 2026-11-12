import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomPort } from '@asenajs/adapter-conformance/helpers';
import { ElysiaAdapter } from '../../../lib/ElysiaAdapter';
import { ElysiaWebsocketAdapter } from '../../../lib/ElysiaWebsocketAdapter';
import page from '../elysia/fixtures/page.html';
import { middleware, recordingLogger, route, startAdapter, stopAdapters } from '../support/adapter';
import { rawGet } from '../support/rawGet';

const dirs: string[] = [];

afterEach(async () => {
  await stopAdapters();

  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function socketPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'elysia-adapter-'));

  dirs.push(dir);

  return join(dir, 'app.sock');
}

function quietAdapter(): ElysiaAdapter {
  return new ElysiaAdapter({ logger: recordingLogger().logger });
}

describe('ElysiaAdapter lifecycle on listen() / stop()', () => {
  it('keeps two adapters in one process apart', async () => {
    const first = await startAdapter((adapter) => {
      adapter.use(middleware(() => new Response('first guard', { status: 401 })));
      adapter.registerRoute(route('GET', '/who', (ctx) => ctx.send('first')));
    });
    const second = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/who', (ctx) => ctx.send('second')));
    });

    expect((await first.fetch('/who')).status).toBe(401);
    expect(await (await second.fetch('/who')).text()).toBe('second');
  });

  it('prints nothing for stop() before start() and for a second stop() (B17)', async () => {
    const log = spyOn(console, 'log');

    try {
      const adapter = quietAdapter();

      adapter.setPort(0);
      await adapter.stop();
      await adapter.start();
      await adapter.stop();
      await adapter.stop();

      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it('awaits an async serveOptions provider, binds no TCP port over a unix socket, and drops its hostname (B18)', async () => {
    const adapter = quietAdapter();
    const unix = socketPath();

    adapter.serveOptions(async () => ({ serveOptions: { hostname: '127.0.0.1', port: randomPort() } }));
    adapter.registerRoute(route('GET', '/u', (ctx) => ctx.send('over unix')));

    const server = await adapter.start({ unix });

    try {
      expect(server.port).toBeUndefined();
      expect(await (await fetch('http://localhost/u', { unix })).text()).toBe('over unix');
    } finally {
      await adapter.stop();
    }
  });

  it('binds the factory port: a port inside serveOptions never takes effect', async () => {
    const configured = randomPort();
    const adapter = quietAdapter();

    adapter.setPort(0);
    adapter.serveOptions(() => ({ serveOptions: { port: configured } }));

    try {
      const server = await adapter.start();

      expect(server.port).not.toBe(configured);
      expect(server.port).toBeGreaterThan(0);
    } finally {
      await adapter.stop();
    }
  });

  it('starts a second adapter on a taken port; reusePort: false from serveOptions brings the failure back (B19)', async () => {
    const port = randomPort();
    const first = quietAdapter();
    const second = quietAdapter();
    const strict = quietAdapter();

    for (const adapter of [first, second, strict]) adapter.setPort(port);

    strict.serveOptions(() => ({ serveOptions: { reusePort: false } }));

    let failure: unknown;

    try {
      await first.start();
      await second.start();
      await strict.start().catch((error: unknown) => {
        failure = error;
      });
    } finally {
      for (const adapter of [first, second, strict]) await adapter.stop();
    }

    expect(String(failure)).toContain(`Is port ${port} in use?`);
  });

  it('adds one beforeExit listener per start that stop never removes (B16, a known Elysia leak)', async () => {
    const before = process.listenerCount('beforeExit');
    const adapter = quietAdapter();

    adapter.setPort(0);

    for (let i = 0; i < 10; i++) {
      await adapter.start();
      await adapter.stop();
    }

    expect(process.listenerCount('beforeExit') - before).toBe(10);
  });

  it('serves an HTML page natively, but its trailing-slash spelling as {} JSON (B30)', async () => {
    const app = await startAdapter((adapter) => {
      adapter.use(middleware(() => new Response('guarded', { status: 401 })));
      adapter.registerHTMLRoute('/page', page, 'Pages', '/');
    });
    const plain = await app.fetch('/page');
    const slashed = await app.fetch('/page/');

    expect([plain.status, plain.headers.get('content-type')?.startsWith('text/html')]).toEqual([200, true]);
    expect([slashed.status, await slashed.text()]).toEqual([200, '{}']);
  });

  it('rejects an HTML route on the path of an API or WebSocket route at boot', async () => {
    await expect(
      startAdapter((adapter) => {
        adapter.registerRoute(route('GET', '/collide/', (ctx) => ctx.send('api')));
        adapter.registerHTMLRoute('/collide', page, 'Pages', '/collide');
      }),
    ).rejects.toThrow('HTML route collision: /collide');

    await expect(
      startAdapter((adapter) => {
        adapter.registerWebsocketRoute({ path: 'live', middlewares: [], websocketService: {} as never });
        adapter.registerHTMLRoute('/live', page, 'Pages', '/');
      }),
    ).rejects.toThrow('HTML route collision: /live');
  });

  it('releases the WebSocket adapter on every stop', async () => {
    const { logger } = recordingLogger();
    const websocketAdapter = new ElysiaWebsocketAdapter(logger);
    const shutdown = spyOn(websocketAdapter, 'shutdown');
    const adapter = new ElysiaAdapter({ logger, websocketAdapter });

    adapter.setPort(0);
    await adapter.start();
    await adapter.stop();
    await adapter.stop();

    expect(shutdown).toHaveBeenCalledTimes(2);
  });

  it('routes fetch-routed requests whose Host is shorter than four characters (B26, standardHostname: false)', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/files/*', (ctx) => ctx.send('wild')));
      adapter.registerRoute(route('GET', '/plain', (ctx) => ctx.send('plain')));
    });
    const port = Number(new URL(app.url('/')).port);
    const wild = await rawGet(port, '/files/a.txt', 'x');
    const unmatched = await rawGet(port, '/nowhere', 'x');

    expect([wild.status, wild.body]).toEqual([200, 'wild']);
    expect([unmatched.status, unmatched.body]).toEqual([404, '{"error":"Not Found"}']);
    expect((await rawGet(port, '/plain', 'x')).status).toBe(200);
  });
});
