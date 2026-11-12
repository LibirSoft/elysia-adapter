import { afterEach, describe, expect, it } from 'bun:test';
import { openWs, type TestSocket, waitFor } from '@asenajs/adapter-conformance/helpers';
import { Elysia, status } from 'elysia';
import { listen, socketPath, stopAll, urlOf } from './helpers';

const sockets: TestSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.raw.close();
  await stopAll();
});

type AnyElysia = Elysia<any, any, any, any, any, any, any>;

function wsUrl(app: AnyElysia, path: string): string {
  return urlOf(app, path).replace(/^http/, 'ws');
}

async function connect(url: string, options?: Parameters<typeof openWs>[1]): Promise<TestSocket> {
  const socket = await openWs(url, options);

  sockets.push(socket);

  return socket;
}

describe('Elysia 1.4.32 .ws()', () => {
  it('[B39] parses text frames before the message handler sees them; binary frames arrive as Buffer', async () => {
    const received: unknown[] = [];
    const app = listen(
      new Elysia().ws('/ws', {
        message(_ws, message) {
          received.push(message);
        },
      }),
    );
    const client = await connect(wsUrl(app, '/ws'));

    for (const frame of ['42', ' 42', '{"a": 1}', 'true', '"quoted"', 'null', 'plain']) client.send(frame);
    client.send(new Uint8Array([1, 2, 3]));

    await waitFor(() => received.length === 8);

    expect(received.slice(0, 7)).toEqual([42, 42, { a: 1 }, true, 'quoted', null, 'plain']);
    expect(Buffer.isBuffer(received[7])).toBe(true);
  });

  it('[B39] ping and pong handlers get the raw socket and no payload', async () => {
    const pings: unknown[][] = [];
    const app = listen(
      new Elysia().ws('/ws', {
        ping(...args: unknown[]) {
          pings.push(args);
        },
      }),
    );
    const client = await connect(wsUrl(app, '/ws'));

    client.ping('payload');
    await waitFor(() => pings.length === 1);

    const [ws, data] = pings[0] as [{ raw?: unknown; data: unknown }, unknown];

    expect(ws.raw).toBeUndefined();
    expect(ws.data).toBeDefined();
    expect(data).toBeUndefined();
  });

  it('[B39] a ws beforeHandle runs twice per upgrade, a global derive once, and a derive status() refuses it', async () => {
    let before = 0;
    let derived = 0;
    const app = listen(
      new Elysia()
        .derive({ as: 'global' }, ({ headers }) => {
          derived += 1;

          if (headers['x-refuse']) return status(403, new Response('no', { status: 403 })) as never;

          return {};
        })
        .ws('/ws', {
          beforeHandle() {
            before += 1;
          },
          message() {},
        }),
    );

    await connect(wsUrl(app, '/ws'));

    expect(before).toBe(2);
    expect(derived).toBe(1);

    const refused = await fetch(urlOf(app, '/ws'), {
      headers: {
        upgrade: 'websocket',
        connection: 'Upgrade',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'sec-websocket-version': '13',
        'x-refuse': '1',
      },
    });

    expect(refused.status).toBe(403);
  });

  it('[B39] a ws beforeHandle given as an array runs once per upgrade', async () => {
    let before = 0;
    const app = listen(
      new Elysia().ws('/ws', {
        beforeHandle: [
          () => {
            before += 1;
          },
        ],
        message() {},
      }),
    );

    await connect(wsUrl(app, '/ws'));

    expect(before).toBe(1);
  });

  it('[B39] ws.raw.data spreads the context: path, a 16-hex id and a property a hook put on the context', async () => {
    let data: { path?: string; id?: string; values?: unknown } | undefined;
    const app = listen(
      new Elysia()
        .derive((context) => {
          (context as { values?: unknown }).values = { user: 'ada' };

          return {};
        })
        .ws('/ws/:room', {
          open(ws) {
            data = ws.raw.data as typeof data;
          },
        }),
    );

    await connect(wsUrl(app, '/ws/lobby'));
    await waitFor(() => data);

    expect(data?.path).toBe('/ws/lobby');
    expect(data?.id).toMatch(/^[0-9a-f]{16}$/);
    expect(data?.values).toEqual({ user: 'ada' });
  });

  it("[B39] a handler's return value is sent to the client", async () => {
    const app = listen(new Elysia().ws('/ws', { message: () => 'echoed' }));
    const client = await connect(wsUrl(app, '/ws'));

    client.send('x');

    expect(await client.nextText()).toBe('echoed');
  });

  it("[B39] a throwing handler runs the app's onError with code undefined and sends its return to the client", async () => {
    const codes: unknown[] = [];
    const app = listen(
      new Elysia()
        .onError(({ code }) => {
          codes.push(code);

          return 'from onError';
        })
        .ws('/ws', {
          message() {
            throw new Error('boom');
          },
        }),
    );
    const client = await connect(wsUrl(app, '/ws'));

    client.send('x');

    expect(await client.nextText()).toBe('from onError');
    expect(codes).toEqual([undefined]);
  });

  it('[B39] a .ws() declared on a plugin does not see the onError hooks of the app that uses it: a throw vanishes', async () => {
    const codes: unknown[] = [];
    let thrown = 0;
    const app = listen(
      new Elysia()
        .onError(({ code }) => {
          codes.push(code);

          return 'from onError';
        })
        .use(
          new Elysia().ws('/ws', {
            message() {
              thrown += 1;
              throw new Error('boom');
            },
          }),
        ),
    );
    const client = await connect(wsUrl(app, '/ws'));

    client.send('x');
    await waitFor(() => thrown === 1);
    await client.expectNoMessage(100);

    expect(codes).toEqual([]);
    expect(client.readyState).toBe(WebSocket.OPEN);
  });

  it('[B39] an upgrade to an unknown path and a plain GET on a ws path end as NOT_FOUND', async () => {
    const codes: unknown[] = [];
    const app = listen(
      new Elysia()
        .onError(({ code }) => {
          codes.push(code);
        })
        .ws('/ws', { message() {} }),
    );

    await expect(openWs(wsUrl(app, '/elsewhere'), { timeout: 1000 })).rejects.toThrow();
    expect((await fetch(urlOf(app, '/ws'))).status).toBe(404);
    expect(codes).toEqual(['NOT_FOUND', 'NOT_FOUND']);
  });

  it('[B14][B39] listen({ websocket }) options sit on top of the handlers Elysia installs', async () => {
    let opened = 0;
    const app = listen(new Elysia().ws('/ws', { open: () => void (opened += 1) }), {
      websocket: { sendPings: false, maxPayloadLength: 4 },
    });
    const client = await connect(wsUrl(app, '/ws'));

    await waitFor(() => opened === 1);
    client.send('more than four bytes');

    expect((await client.closed).code).toBe(1009);
  });

  it('[B39] app.stop(true) with an open socket resolves and the client sees 1001', async () => {
    const app = new Elysia().ws('/ws', { message() {} });

    app.listen({ port: 0 });

    const client = await connect(wsUrl(app, '/ws'));

    await app.stop(true);

    expect((await client.closed).code).toBe(1001);
  });

  it('[B18][B39] a WebSocket upgrade works over a unix socket', async () => {
    const unix = socketPath();
    const app = listen(new Elysia().ws('/ws', { message: () => 'over unix' }), { port: undefined, unix });
    const client = await connect(`ws+unix://${unix}:/ws`);

    client.send('x');

    expect(await client.nextText()).toBe('over unix');
    expect(app.server?.port).toBeUndefined();
  });
});
