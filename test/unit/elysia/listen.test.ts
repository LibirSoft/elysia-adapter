import { afterEach, describe, expect, it } from 'bun:test';
import { randomPort } from '@asenajs/adapter-conformance/helpers';
import { Elysia } from 'elysia';
import { listen, silenced, socketPath, stopAll, urlOf } from './helpers';

afterEach(stopAll);

describe('Elysia 1.4.32 listen() / stop()', () => {
  it('[B14] listen() returns the app and exposes the Bun server it created as app.server', async () => {
    const app = new Elysia().get('/x', () => 'x');
    const returned = app.listen({ port: 0 });

    try {
      expect(returned).toBe(app);
      expect(typeof app.server?.port).toBe('number');
      expect(await (await fetch(urlOf(app, '/x'))).text()).toBe('x');
    } finally {
      await app.stop(true);
    }
  });

  it('[B14] listen options are spread after Elysia defaults, and their routes are overwritten', async () => {
    const app = listen(
      new Elysia().get('/x', () => 'x'),
      {
        development: false,
        routes: { '/from-options': new Response('options') },
      },
    );

    expect(app.server?.development).toBe(false);
    expect((await fetch(urlOf(app, '/from-options'))).status).toBe(404);
  });

  it('[B17] stop() before listen() and a second stop() print through console.log and resolve', async () => {
    const neverStarted = new Elysia();
    const before = await silenced(() => neverStarted.stop());

    expect(before.logged.length).toBe(1);
    expect(String(before.logged[0][0])).toContain("Elysia isn't running");

    const app = listen(new Elysia());

    await app.stop(true);
    expect(app.server).toBeNull();

    const twice = await silenced(() => app.stop(true));

    expect(twice.logged.length).toBe(1);
    expect(String(twice.logged[0][0])).toContain("Elysia isn't running");
  });

  it('[B18] listen({ unix }) serves over the socket with no port and no request IP', async () => {
    const unix = socketPath();
    const app = new Elysia().get('/ip', ({ server, request }) => String(server?.requestIP(request)));

    app.listen({ unix } as never);

    try {
      expect(app.server?.port).toBeUndefined();
      expect(app.server?.url.protocol).toBe('unix:');

      const response = await fetch('http://localhost/ip', { unix });

      expect(await response.text()).toBe('null');
    } finally {
      await app.stop(true);
    }
  });

  it('[B18] a hostname together with unix throws', () => {
    const app = new Elysia().get('/', () => 'x');

    expect(() => app.listen({ unix: socketPath(), hostname: 'localhost' } as never)).toThrow(
      'Cannot specify both hostname and unix',
    );
  });

  it('[B19] a second app on the same explicit port starts; reusePort: false brings the failure back', async () => {
    const port = randomPort();
    const first = listen(
      new Elysia().get('/', () => 'first'),
      { port },
    );
    const second = listen(
      new Elysia().get('/', () => 'second'),
      { port },
    );

    expect(first.server?.port).toBe(port);
    expect(second.server?.port).toBe(port);

    expect(() => new Elysia().listen({ port, reusePort: false })).toThrow(`Is port ${port} in use?`);
  });
});
