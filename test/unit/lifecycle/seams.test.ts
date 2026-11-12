import { afterEach, describe, expect, it } from 'bun:test';
import { ElysiaWebsocketAdapter } from '../../../lib/ElysiaWebsocketAdapter';
import { createStaticHandler } from '../../../lib/static';
import { createStream, takeStream } from '../../../lib/stream';
import { prepareLegacyValidator } from '../../../lib/validation';
import { recordingLogger, route, startAdapter, stopAdapters } from '../support/adapter';

afterEach(stopAdapters);

describe('seams for the feature stages', () => {
  it('each seam fails loudly, naming its work order', () => {
    const { logger } = recordingLogger();
    const ws = new ElysiaWebsocketAdapter(logger);

    expect(() => prepareLegacyValidator({}, { cache: true, routeLabel: 'GET /x', logger })).toThrow('(WP-08)');
    expect(() => createStaticHandler({} as never, {} as never)).toThrow('(WP-09)');
    expect(() => createStream('stream', async () => {}, undefined, { request: new Request('http://x/') })).toThrow(
      '(WP-10)',
    );
    expect(() => ws.registerWebSocket()).toThrow('(WP-11)');
    expect(() => ws.prepareWebSocket()).toThrow('(WP-11)');
    expect(() => ws.mount({} as never, [], {} as never)).toThrow('(WP-11)');
    expect(() => ws.listenOptions()).toThrow('(WP-11)');
    expect(() => ws.startWebsocket({} as never)).toThrow('(WP-11)');
  });

  it('takeStream finds no stream in a plain value, so plain handlers are unaffected', () => {
    expect(takeStream(new Response('x'))).toBeUndefined();
    expect(takeStream(undefined)).toBeUndefined();
  });

  it('refuses to start a route whose feature is not in yet, naming the work order', async () => {
    const cases: [string, Parameters<typeof route>[3]][] = [
      ['(WP-08)', { validator: { json: { handle: () => ({}), override: false } } as never }],
      ['(WP-09)', { staticServe: { root: '.' } as never }],
    ];

    for (const [workOrder, extra] of cases) {
      await expect(
        startAdapter((adapter) => {
          adapter.registerRoute(route('GET', '/feature', (ctx) => ctx.send('x'), extra));
        }),
      ).rejects.toThrow(workOrder);
    }

    await expect(
      startAdapter((adapter) => {
        adapter.registerWebsocketRoute({ path: '/ws', middlewares: [], websocketService: {} as never });
      }),
    ).rejects.toThrow('(WP-11)');
  });

  it('starts silently when only implemented parts are registered', async () => {
    const { logger, entries } = recordingLogger();

    await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/plain', (ctx) => ctx.send('x')));
    }, logger);

    expect(entries.filter((entry) => entry.level === 'warn' || entry.level === 'error')).toEqual([]);
  });
});
