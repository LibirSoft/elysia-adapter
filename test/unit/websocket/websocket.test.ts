import { afterEach, describe, expect, it } from 'bun:test';
import { waitFor, withTimeout } from '@asenajs/adapter-conformance/helpers';
import { AsenaWebSocketService, type Socket, type WebSocketTransport } from '@asenajs/asena/web-socket';
import { ElysiaWebsocketAdapter } from '../../../lib/ElysiaWebsocketAdapter';
import { middleware, recordingLogger } from '../support/adapter';
import { namespaced, startWs, stopWs, upgradeHeaders } from './support';

afterEach(stopWs);

class Recorder extends AsenaWebSocketService<any> {
  public opened: Socket[] = [];

  public messages: unknown[] = [];

  public pings: unknown[] = [];

  public pongs: unknown[] = [];

  public closes: [string, number, string][] = [];

  public drains = 0;

  public override onOpen(ws: Socket): void {
    this.opened.push(ws);
  }

  public override onMessage(ws: Socket, message: unknown): void {
    this.messages.push(message);

    if (message === 'whoami') ws.send(ws.id);
  }

  public override onPing(_ws: Socket, data: Buffer): void {
    this.pings.push(data);
  }

  public override onPong(_ws: Socket, data: Buffer): void {
    this.pongs.push(data);
  }

  public override onClose(ws: Socket, code: number, reason: string): void {
    this.closes.push([ws.id, code, reason]);
  }

  public override onDrain(): void {
    this.drains += 1;
  }
}

describe('ElysiaWebsocketAdapter on .ws()', () => {
  it('opens a socket per connection, keyed by the id Elysia gave ws.raw.data, and closes it with its code', async () => {
    const service = namespaced(new Recorder(), 'chat');
    const app = await startWs({ mounts: [{ service }] });
    const client = await app.connect('/chat');

    await waitFor(() => service.opened.length === 1);

    const socket = service.opened[0];

    expect(socket.id).toMatch(/^[0-9a-f]{16}$/);
    expect(socket.namespace).toBe('chat');
    expect(socket.data.path).toBe('/chat');
    expect(service.sockets.get(socket.id)).toBe(socket);

    client.send('whoami');
    expect(await client.nextText()).toBe(socket.id);

    await client.close(4000, 'bye');
    await waitFor(() => service.closes.length === 1);

    expect(service.closes).toEqual([[socket.id, 4000, 'bye']]);
    expect(service.sockets.size).toBe(0);
  });

  it('[B39] hands onMessage text frames as strings, re-serialising what Elysia parsed, and binary frames as bytes', async () => {
    const service = namespaced(new Recorder(), 'frames');
    const app = await startWs({ mounts: [{ service }] });
    const client = await app.connect('/frames');

    for (const frame of ['42', ' 42', '{"a": 1}', 'true', '"quoted"', 'null', 'plain', '1e3']) client.send(frame);
    client.send(new Uint8Array([0, 255, 7]));

    await waitFor(() => service.messages.length === 9);

    expect(service.messages.slice(0, 8)).toEqual(['42', '42', '{"a":1}', 'true', 'quoted', 'null', 'plain', '1000']);
    expect([...(service.messages[8] as Buffer)]).toEqual([0, 255, 7]);
  });

  it('[B39] plain text that Number() accepts reaches onMessage as Elysia converted it; Infinity stays Infinity', async () => {
    const service = namespaced(new Recorder(), 'numeric');
    const app = await startWs({ mounts: [{ service }] });
    const client = await app.connect('/numeric');

    const frames = ['05321234567', 'Infinity', '-Infinity', '0x1F', '1.50', '-0', '+7', 'false', '[1, 2]'];

    for (const frame of frames) client.send(frame);

    await waitFor(() => service.messages.length === frames.length);

    expect(service.messages).toEqual(['5321234567', 'Infinity', '-Infinity', '31', '1.5', '0', '7', 'false', '[1,2]']);
  });

  it('[B39] onPing receives an empty Buffer because Elysia drops the ping payload', async () => {
    const service = namespaced(new Recorder(), 'pings');
    const app = await startWs({ mounts: [{ service }] });
    const client = await app.connect('/pings');

    client.ping('payload');
    await waitFor(() => service.pings.length === 1);

    expect(Buffer.isBuffer(service.pings[0])).toBe(true);
    expect((service.pings[0] as Buffer).length).toBe(0);
  });

  it("heartbeat 'adapter' pings every heartbeatInterval and onPong gets an empty Buffer", async () => {
    const service = namespaced(new Recorder(), 'beat');
    const app = await startWs({ mounts: [{ service }], wsOptions: { heartbeatInterval: 20 } });
    const client = await app.connect('/beat');

    await waitFor(() => service.pongs.length >= 2);

    expect(client.pings).toBeGreaterThanOrEqual(2);
    expect((service.pongs[0] as Buffer).length).toBe(0);
    expect(app.websocketAdapter.listenOptions()).toEqual({ sendPings: false });
  });

  it("heartbeat 'native' hands sendPings to Bun and starts no adapter heartbeat", async () => {
    const service = namespaced(new Recorder(), 'native');
    const app = await startWs({
      mounts: [{ service }],
      wsOptions: { sendPingStrategy: 'native', heartbeatInterval: 10 },
    });
    const client = await app.connect('/native');

    await Bun.sleep(60);

    expect(client.pings).toBe(0);
    expect(app.websocketAdapter.listenOptions()).toEqual({ sendPings: true });
  });

  it('maps WSOptions onto the Bun options listen({ websocket }) takes, maxPayloadLimit included', async () => {
    const service = namespaced(new Recorder(), 'limits');
    const app = await startWs({
      mounts: [{ service }],
      wsOptions: { maxPayloadLimit: 8, idleTimeout: 60, publishToSelf: true, backpressureLimit: 1024 },
    });

    expect(app.websocketAdapter.listenOptions()).toEqual({
      sendPings: false,
      maxPayloadLength: 8,
      idleTimeout: 60,
      publishToSelf: true,
      backpressureLimit: 1024,
    });

    const client = await app.connect('/limits');

    client.send('more than eight bytes');

    expect((await client.closed).code).toBe(1009);
  });

  it('[B39] runs an upgrade middleware exactly once per upgrade and refuses with 403 on false', async () => {
    let runs = 0;
    const service = namespaced(new Recorder(), 'guarded');
    const app = await startWs({
      mounts: [
        {
          service,
          middlewares: [
            middleware(async (ctx, next) => {
              runs += 1;

              if (ctx.req.headers.get('x-deny')) return false;

              await next();
            }),
          ],
        },
      ],
    });

    await app.connect('/guarded');
    await waitFor(() => service.opened.length === 1);

    expect(runs).toBe(1);

    const refused = await app.fetch('/guarded', { headers: { ...upgradeHeaders, 'x-deny': '1' } });

    expect(refused.status).toBe(403);
    expect(runs).toBe(2);
    expect(service.opened.length).toBe(1);
  });

  it('carries setWebSocketValue from an upgrade middleware into socket.data.values', async () => {
    const service = namespaced(new Recorder(), 'values');
    const app = await startWs({
      mounts: [
        {
          service,
          middlewares: [
            middleware(async (ctx, next) => {
              ctx.setWebSocketValue({ user: 'ada' });
              await next();
            }),
          ],
        },
      ],
    });

    await app.connect('/values');
    await waitFor(() => service.opened.length === 1);

    expect(service.opened[0].data.values).toEqual({ user: 'ada' });
  });

  it('getWebSocketValue in a later upgrade middleware reads what an earlier one set', async () => {
    const read: unknown[] = [];
    const service = namespaced(new Recorder(), 'readback');
    const app = await startWs({
      mounts: [
        {
          service,
          middlewares: [
            middleware(async (ctx, next) => {
              ctx.setWebSocketValue({ user: 'ada' });
              await next();
            }),
            middleware(async (ctx, next) => {
              read.push(ctx.getWebSocketValue());
              await next();
            }),
          ],
        },
      ],
    });

    await app.connect('/readback');
    await waitFor(() => service.opened.length === 1);

    expect(read).toEqual([{ user: 'ada' }]);
  });

  it('[B39] answers an upgrade to an unregistered namespace and a plain GET on a WebSocket path with 404', async () => {
    const service = namespaced(new Recorder(), 'known');
    const app = await startWs({ mounts: [{ service }] });

    expect((await app.fetch('/unknown', { headers: upgradeHeaders })).status).toBe(404);
    expect((await app.fetch('/known')).status).toBe(404);
  });

  it('[B39] a throwing onMessage reaches neither the HTTP error handler nor the client, and is logged', async () => {
    const { logger, entries } = recordingLogger();
    let errorHandlerCalls = 0;

    class Thrower extends AsenaWebSocketService<any> {
      public override onMessage(): void {
        throw new Error('boom');
      }
    }

    const service = namespaced(new Thrower(), 'thrower');
    const app = await startWs({
      mounts: [{ service }],
      logger,
      errorHandler: () => {
        errorHandlerCalls += 1;

        return new Response('handled');
      },
    });
    const client = await app.connect('/thrower');

    client.send('x');
    await client.expectNoMessage(100);

    expect(errorHandlerCalls).toBe(0);
    expect(client.readyState).toBe(WebSocket.OPEN);
    expect(entries.filter((entry) => entry.level === 'error').map((entry) => entry.meta?.error?.message)).toEqual([
      'boom',
    ]);
  });

  it('serves a path-parameter namespace through the route Elysia matched', async () => {
    const service = namespaced(new Recorder(), 'room/:id');
    const app = await startWs({ mounts: [{ service }] });

    await app.connect('/room/7');
    await waitFor(() => service.opened.length === 1);

    expect(service.opened[0].data.path).toBe('/room/7');
  });

  it('[B18] upgrades over a unix socket', async () => {
    const service = namespaced(new Recorder(), 'unix');
    const app = await startWs({ mounts: [{ service }], unix: true });
    const client = await app.connect('/unix');

    client.send('whoami');

    expect(await client.nextText()).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('ElysiaWebsocketAdapter transport and shutdown', () => {
  it('awaits transport.init before start() resolves and shares one server across services', async () => {
    let initialised = false;
    const transport: WebSocketTransport = {
      init: async () => {
        await Bun.sleep(20);
        initialised = true;
      },
      publish: () => {},
      publishRemote: () => {},
    };
    const first = namespaced(new Recorder(), 'one');
    const second = namespaced(new Recorder(), 'two');

    await startWs({ mounts: [{ service: first }, { service: second }], transport });

    expect(initialised).toBe(true);
    expect(first.server).toBeDefined();
    expect(first.server).toBe(second.server);
  });

  it('defaults to BunLocalTransport on the server Elysia created', async () => {
    const service = namespaced(new Recorder(), 'local');
    const app = await startWs({ mounts: [{ service }] });
    const client = await app.connect('/local');

    await waitFor(() => service.opened.length === 1);
    service.in({ hello: 'all' });

    expect(await client.nextJson()).toEqual({ hello: 'all' });
  });

  it('warns once at start when the transport has no publishRemote()', async () => {
    const { logger, entries } = recordingLogger();
    const service = namespaced(new Recorder(), 'legacy');

    await startWs({ mounts: [{ service }], logger, transport: { publish: () => {} } });

    expect(entries.filter((entry) => entry.level === 'warn' && entry.message.includes('publishRemote'))).toHaveLength(
      1,
    );
  });

  it('stop() closes open sockets with 1001, runs onClose and destroys the transport', async () => {
    let destroyed = 0;
    const service = namespaced(new Recorder(), 'closing');
    const app = await startWs({
      mounts: [{ service }],
      transport: {
        publish: () => {},
        publishRemote: () => {},
        destroy: async () => {
          destroyed += 1;
        },
      },
    });
    const client = await app.connect('/closing');

    await waitFor(() => service.opened.length === 1);
    await withTimeout(app.adapter.stop(false), 2000, 'stop(false)');

    expect((await client.closed).code).toBe(1001);
    expect(destroyed).toBe(1);
    await waitFor(() => service.closes.length === 1);
  });

  it('a socket whose close() throws during stop(true) is logged, and the other sockets and the transport still close', async () => {
    const { logger, entries } = recordingLogger();
    let destroyed = 0;
    const service = namespaced(new Recorder(), 'throwing-close');
    const app = await startWs({
      mounts: [{ service }],
      logger,
      transport: {
        publish: () => {},
        publishRemote: () => {},
        destroy: async () => {
          destroyed += 1;
        },
      },
    });
    await app.connect('/throwing-close');
    const second = await app.connect('/throwing-close');

    await waitFor(() => service.opened.length === 2);
    service.opened[0].close = () => {
      throw new Error('close failed');
    };
    await withTimeout(app.adapter.stop(true), 2000, 'stop(true)');

    expect(await second.closed).toMatchObject({ code: 1001, reason: 'Server shutting down' });
    expect(destroyed).toBe(1);
    expect(
      entries.filter((entry) => entry.level === 'error' && entry.message.includes('closing a socket during shutdown')),
    ).toHaveLength(1);
  });

  it('settles shutdown within its bound when transport.destroy() never settles', async () => {
    const { logger, entries } = recordingLogger();
    const adapter = new ElysiaWebsocketAdapter(logger);

    adapter.transport = { publish: () => {}, publishRemote: () => {}, destroy: () => new Promise(() => {}) };

    await withTimeout(adapter.shutdown(30), 1000, 'shutdown');

    expect(entries.filter((entry) => entry.level === 'error')).toHaveLength(1);
  });

  it('shutdown() on an adapter that never started is silent', async () => {
    const { logger, entries } = recordingLogger();

    await new ElysiaWebsocketAdapter(logger).shutdown();

    expect(entries).toEqual([]);
  });

  it('serves sockets again after a stop and a second start', async () => {
    const service = namespaced(new Recorder(), 'again');
    const app = await startWs({ mounts: [{ service }] });

    await app.adapter.stop(true);

    const server = await app.adapter.start();
    const client = await import('@asenajs/adapter-conformance/helpers').then(({ openWs }) =>
      openWs(`${server.url.href.replace(/^http/, 'ws').replace(/\/$/, '')}/again`),
    );

    client.send('whoami');

    expect(await client.nextText()).toMatch(/^[0-9a-f]{16}$/);
    client.raw.close();
  });
});
