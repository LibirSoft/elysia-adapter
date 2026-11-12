import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { AsenaContext, AsenaSSEStreamWriter, AsenaStreamWriter } from '@asenajs/asena/adapter';
import { middleware, recordingLogger, route, startAdapter, stopAdapters } from '../support/adapter';

afterEach(stopAdapters);

type Ctx = AsenaContext<Request, Response>;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

async function waitUntil(check: () => boolean, timeout = 2000): Promise<void> {
  const started = performance.now();

  while (!check()) {
    if (performance.now() - started > timeout) throw new Error('waitUntil timed out');

    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function silence(): { calls: () => unknown[][]; restore: () => void } {
  const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((name) =>
    spyOn(console, name).mockImplementation(() => {}),
  );

  return {
    calls: () => spies.flatMap((spy) => spy.mock.calls),
    restore: () => spies.forEach((spy) => spy.mockRestore()),
  };
}

describe('streaming on generators', () => {
  it('streamSSE answers text/event-stream with no-cache; streamText text/plain with nosniff', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/sse', (ctx: Ctx) => ctx.streamSSE(async (s) => s.writeSSE({ data: 'x' }))));
      adapter.registerRoute(route('GET', '/text', (ctx: Ctx) => ctx.streamText(async (s) => s.write('t'))));
    });

    const sse = await app.fetch('/sse');

    expect(sse.headers.get('content-type')).toBe('text/event-stream');
    expect(sse.headers.get('cache-control')).toBe('no-cache');
    expect(await sse.text()).toBe('data: x\n\n');

    const text = await app.fetch('/text');

    expect(text.headers.get('content-type')).toContain('text/plain');
    expect(text.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await text.text()).toBe('t');
  });

  it('the status and headers wait for the first write (Elysia awaits the first chunk, Bun the first byte)', async () => {
    const latch = deferred();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/sse', (ctx: Ctx) =>
          ctx.streamSSE(async (s) => {
            await latch.promise;
            await s.writeSSE({ data: 'late' });
          }),
        ),
      );
    });

    let answered = false;
    const pending = app.fetch('/sse').then((response) => {
      answered = true;

      return response;
    });

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(answered).toBe(false);

    latch.resolve();

    const response = await pending;

    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(await response.text()).toBe('data: late\n\n');
  });

  it('a callback that writes nothing answers an empty body with the stream headers', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/nothing', (ctx: Ctx) => ctx.streamSSE(async () => {})));
    });

    const response = await app.fetch('/nothing');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(await response.text()).toBe('');
  });

  it('writeSSE writes id, event, retry, then data, in that order', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/order', (ctx: Ctx) =>
          ctx.streamSSE(async (s) => s.writeSSE({ retry: 5, data: 'a\r\nb', event: 'e', id: '1' })),
        ),
      );
    });

    expect(await (await app.fetch('/order')).text()).toBe('id: 1\nevent: e\nretry: 5\ndata: a\ndata: b\n\n');
  });

  it('a comment-only frame is written as comment lines; a comment with data comes first', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/comment', (ctx: Ctx) =>
          ctx.streamSSE(async (s) => {
            await s.writeSSE({ comment: 'ping' });
            await s.writeSSE({ comment: 'a\nb', data: 'd', event: 'e' });
          }),
        ),
      );
    });

    expect(await (await app.fetch('/comment')).text()).toBe(': ping\n\n: a\n: b\nevent: e\ndata: d\n\n');
  });

  it('write on an SSE writer is sent as is, not wrapped in data:', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/raw', (ctx: Ctx) =>
          ctx.streamSSE(async (s) => {
            await s.write('retry: 1\n\n');
            await s.write(new TextEncoder().encode('data: bytes\n\n'));
            await s.writeln(': line');
          }),
        ),
      );
    });

    expect(await (await app.fetch('/raw')).text()).toBe('retry: 1\n\ndata: bytes\n\n: line\n');
  });

  it('a frame with neither data nor comment rejects and writes nothing', async () => {
    let rejected: unknown;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/empty', (ctx: Ctx) =>
          ctx.streamSSE(async (s) => {
            await s.writeSSE({ data: 'before' });
            await s.writeSSE({ event: 'empty' }).catch((error: unknown) => {
              rejected = error;
            });
            await s.writeSSE({ data: 'after' });
          }),
        ),
      );
    });

    expect(await (await app.fetch('/empty')).text()).toBe('data: before\n\ndata: after\n\n');
    expect(rejected).toBeInstanceOf(Error);
  });

  it('a frame sse() refuses (a newline in the id) rejects writeSSE instead of breaking the stream', async () => {
    let rejected: unknown;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/bad-id', (ctx: Ctx) =>
          ctx.streamSSE(async (s) => {
            await s.writeSSE({ data: 'x', id: 'a\nb' }).catch((error: unknown) => {
              rejected = error;
            });
            await s.writeSSE({ data: 'ok' });
          }),
        ),
      );
    });

    expect(await (await app.fetch('/bad-id')).text()).toBe('data: ok\n\n');
    expect(rejected).toBeInstanceOf(TypeError);
  });

  it('write after close writes nothing and resolves; close() twice resolves; closed is true', async () => {
    const seen: { closed?: boolean; second?: boolean } = {};
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/closed', (ctx: Ctx) =>
          ctx.stream(async (s) => {
            await s.write('a');
            await s.close();
            await s.write('b');
            await s.writeln('c');
            await s.close();
            seen.closed = s.closed;
            seen.second = true;
          }),
        ),
      );
    });

    expect(await (await app.fetch('/closed')).text()).toBe('a');
    await waitUntil(() => seen.second === true);
    expect(seen.closed).toBe(true);
  });

  it('a callback that returns without close() still ends the response', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/done', (ctx: Ctx) => ctx.stream(async (s) => s.write('only'))));
    });

    expect(await (await app.fetch('/done')).text()).toBe('only');
  });

  it('a callback that never returns stays open until the client leaves, then onAbort fires and aborted is true', async () => {
    const probe: { aborted: number; writer?: AsenaStreamWriter } = { aborted: 0 };
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/forever', (ctx: Ctx) =>
          ctx.stream(async (s) => {
            probe.writer = s;
            s.onAbort(() => {
              probe.aborted++;
            });
            await s.write('hello');
            await new Promise(() => {});
          }),
        ),
      );
    });

    const controller = new AbortController();
    const response = await app.fetch('/forever', { signal: controller.signal });
    const reader = response.body!.getReader();

    expect(new TextDecoder().decode((await reader.read()).value)).toBe('hello');

    controller.abort();
    await reader.cancel().catch(() => undefined);
    await waitUntil(() => probe.aborted > 0);

    expect(probe.aborted).toBe(1);
    expect(probe.writer!.aborted).toBe(true);
    expect(probe.writer!.closed).toBe(false);
    await expect(probe.writer!.write('late')).resolves.toBeUndefined();
  });

  it('a slow reader holds the writer back instead of buffering every write', async () => {
    const chunk = new Uint8Array(64 * 1024);
    const total = 1000;
    let resolved = 0;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/slow', (ctx: Ctx) =>
          ctx.stream(async (s) => {
            for (let i = 0; i < total; i++) {
              await s.write(chunk);
              resolved++;
            }
          }),
        ),
      );
    });

    const response = await app.fetch('/slow');

    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(resolved).toBeLessThan(total);

    const body = await response.arrayBuffer();

    expect(body.byteLength).toBe(total * chunk.byteLength);
    expect(resolved).toBe(total);
  });

  it('pipe forwards a ReadableStream and the writer stays usable', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/pipe', (ctx: Ctx) =>
          ctx.stream(async (s) => {
            await s.write('head|');
            await s.pipe(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(new TextEncoder().encode('piped'));
                  controller.close();
                },
              }),
            );
            await s.write('|tail');
          }),
        ),
      );
    });

    expect(await (await app.fetch('/pipe')).text()).toBe('head|piped|tail');
  });

  it('a header a middleware sets on context.res after next() reaches the streamed response', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/mw', (ctx: Ctx) => ctx.streamText(async (s) => s.write('body')), {
          middlewares: [
            middleware(async (ctx: Ctx, next) => {
              await next();
              ctx.res.headers.set('x-after', String(ctx.res.status));
            }),
          ],
        }),
      );
    });

    const response = await app.fetch('/mw');

    expect(response.headers.get('x-after')).toBe('200');
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(await response.text()).toBe('body');
  });

  it('a content type staged through setResponseHeader survives stream()', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/csv', (ctx: Ctx) => {
          ctx.setResponseHeader!('content-type', 'text/csv');

          return ctx.stream(async (s) => s.writeln('a,b'));
        }),
      );
    });

    const response = await app.fetch('/csv');

    expect(response.headers.get('content-type')).toBe('text/csv');
    expect(await response.text()).toBe('a,b\n');
  });

  it('stream() stages no content type, so Elysia infers it from the first chunk', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/bin', (ctx: Ctx) => ctx.stream(async (s) => s.write(new Uint8Array([1])))));
      adapter.registerRoute(route('GET', '/str', (ctx: Ctx) => ctx.stream(async (s) => s.write('s'))));
    });

    const bin = await app.fetch('/bin');
    const str = await app.fetch('/str');

    expect(bin.headers.get('content-type')).toBe('application/json');
    expect(str.headers.get('content-type')).toBe('text/plain');
    expect([...new Uint8Array(await bin.arrayBuffer())]).toEqual([1]);
    expect(await str.text()).toBe('s');
  });

  it('a stream a middleware replaced after next() never runs its callback', async () => {
    let ran = false;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route(
          'GET',
          '/replaced',
          (ctx: Ctx) =>
            ctx.stream(async (s) => {
              ran = true;
              await s.write('never');
            }),
          {
            middlewares: [
              middleware(async (_ctx: Ctx, next) => {
                await next();

                return new Response('replaced', { status: 202 });
              }),
            ],
          },
        ),
      );
    });

    const response = await app.fetch('/replaced');

    expect(response.status).toBe(202);
    expect(await response.text()).toBe('replaced');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ran).toBe(false);
  });

  it('a store a middleware entered around next() reaches the stream callback', async () => {
    const als = new AsyncLocalStorage<string>();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/als', (ctx: Ctx) => ctx.streamText(async (s) => s.write(als.getStore() ?? 'none')), {
          middlewares: [middleware((_ctx: Ctx, next) => als.run('request-store', next))],
        }),
      );
    });

    expect(await (await app.fetch('/als')).text()).toBe('request-store');
  });

  it('a mid-stream error with an error callback prints nothing and the callback owns the tail', async () => {
    const consoles = silence();

    try {
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('GET', '/err', (ctx: Ctx) =>
            ctx.streamSSE(
              async (s) => {
                await s.writeSSE({ data: 'partial' });
                throw new Error('boom');
              },
              async (error: Error, s: AsenaSSEStreamWriter) => s.writeSSE({ event: 'error', data: error.message }),
            ),
          ),
        );
      });

      expect(await (await app.fetch('/err')).text()).toBe('data: partial\n\nevent: error\ndata: boom\n\n');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(consoles.calls()).toEqual([]);
    } finally {
      consoles.restore();
    }
  });

  it('a non-Error throw reaches the error callback as an Error carrying it as cause', async () => {
    let received: unknown;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/str', (ctx: Ctx) =>
          ctx.stream(
            async () => {
              throw 'plain string';
            },
            async (error: Error, s: AsenaStreamWriter) => {
              received = error;
              await s.write('handled');
            },
          ),
        ),
      );
    });

    expect(await (await app.fetch('/str')).text()).toBe('handled');
    expect(received).toBeInstanceOf(Error);
    expect((received as Error).cause).toBe('plain string');
  });

  it('a mid-stream error without an error callback is reported the way Elysia reports a throwing generator', async () => {
    const consoles = silence();

    try {
      const app = await startAdapter((adapter) => {
        adapter.registerRoute(
          route('GET', '/unhandled', (ctx: Ctx) =>
            ctx.stream(async (s) => {
              await s.write('partial');
              throw new Error('unhandled');
            }),
          ),
        );
      });

      const response = await app.fetch('/unhandled');

      expect(response.status).toBe(200);
      expect(await response.text()).toBe('partial');
      await waitUntil(() => consoles.calls().length > 0);
      expect((consoles.calls()[0]![0] as Error).message).toBe('unhandled');
    } finally {
      consoles.restore();
    }
  });

  it('an unhandled error before the first write reaches the Asena error handler, not Bun', async () => {
    const seen: unknown[] = [];
    const app = await startAdapter((adapter) => {
      adapter.onError((error: Error) => {
        seen.push(error);

        return new Response(JSON.stringify({ handled: error.message }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        });
      });
      adapter.registerRoute(
        route('GET', '/early', (ctx: Ctx) =>
          ctx.streamSSE(async () => {
            throw new Error('early');
          }),
        ),
      );
    });

    const response = await app.fetch('/early');

    expect(response.status).toBe(503);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({ handled: 'early' });
    expect((seen[0] as Error).message).toBe('early');
  });

  it('an error callback that throws before the first write answers the default 500 and is logged', async () => {
    const { logger, entries } = recordingLogger();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/early', (ctx: Ctx) =>
          ctx.streamSSE(
            async () => {
              throw new Error('early');
            },
            async () => {
              throw new Error('onError also throws');
            },
          ),
        ),
      );
    }, logger);

    const response = await app.fetch('/early');

    expect(response.status).toBe(500);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({ error: 'Internal Server Error' });
    expect(entries.map((entry) => [entry.level, entry.message])).toEqual([['error', 'ElysiaAdapter: request failed']]);
    expect((entries[0]!.meta.error as Error).message).toBe('onError also throws');
  });

  it('a stream an error handler returns is refused loudly and its callback never runs', async () => {
    const { logger, entries } = recordingLogger();
    let ran = false;
    const app = await startAdapter((adapter) => {
      adapter.onError((_error: Error, ctx: Ctx) =>
        ctx.streamSSE(async (s) => {
          ran = true;
          await s.writeSSE({ data: 'never' });
        }),
      );
      adapter.registerRoute(
        route('GET', '/throws', () => {
          throw new Error('handler failed');
        }),
      );
    }, logger);

    const response = await app.fetch('/throws');

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal Server Error' });
    expect((entries[0]!.meta.handlerError as Error).message).toContain('only from a route handler');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ran).toBe(false);
  });

  it('a stream a middleware short-circuits with is refused loudly and its callback never runs', async () => {
    const { logger, entries } = recordingLogger();
    let ran = false;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/short', () => new Response('handler'), {
          middlewares: [
            middleware((ctx: Ctx) =>
              ctx.stream(async (s) => {
                ran = true;
                await s.write('never');
              }),
            ),
          ],
        }),
      );
    }, logger);

    const response = await app.fetch('/short');

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal Server Error' });
    expect((entries[0]!.meta.error as Error).message).toContain('only from a route handler');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ran).toBe(false);
  });

  it('a stream a middleware returns after next() is refused loudly and its callback never runs', async () => {
    const { logger, entries } = recordingLogger();
    let ran = false;
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/after', () => new Response('handler'), {
          middlewares: [
            middleware(async (ctx: Ctx, next) => {
              await next();

              return ctx.stream(async (s) => {
                ran = true;
                await s.write('never');
              });
            }),
          ],
        }),
      );
    }, logger);

    const response = await app.fetch('/after');

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Internal Server Error' });
    expect((entries[0]!.meta.error as Error).message).toContain('only from a route handler');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ran).toBe(false);
  });

  it('a middleware returning the handler stream after next() still streams it', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        route('GET', '/same', (ctx: Ctx) => ctx.streamText(async (s) => s.write('streamed')), {
          middlewares: [
            middleware(async (ctx: Ctx, next) => {
              await next();

              return ctx.res;
            }),
          ],
        }),
      );
    });

    const response = await app.fetch('/same');

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('streamed');
  });
});
