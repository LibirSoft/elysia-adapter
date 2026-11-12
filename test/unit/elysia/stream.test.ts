import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { Elysia, sse } from 'elysia';
import { listen, stopAll, urlOf } from './helpers';

afterEach(stopAll);

const encoder = new TextEncoder();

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

describe('Elysia 1.4.32 streaming', () => {
  it('[B37] a returned async generator object is streamed, the first chunk before the generator finishes', async () => {
    const latch = deferred();
    let finished = false;
    const app = listen(
      new Elysia().get('/g', () =>
        (async function* () {
          yield 'first|';
          await latch.promise;
          yield 'second';
          finished = true;
        })(),
      ),
    );

    const response = await fetch(urlOf(app, '/g'));
    const reader = response.body!.getReader();
    const first = await reader.read();

    expect(new TextDecoder().decode(first.value)).toBe('first|');
    expect(finished).toBe(false);
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.headers.get('content-type')).toBe('text/plain');

    latch.resolve();

    const second = await reader.read();

    expect(new TextDecoder().decode(second.value)).toBe('second');
    expect((await reader.read()).done).toBe(true);
  });

  it('[B37] with no content type staged, a Uint8Array first chunk makes Elysia answer application/json', async () => {
    const app = listen(
      new Elysia().get('/bytes', () =>
        (async function* () {
          yield new Uint8Array([0x00, 0xff]);
        })(),
      ),
    );

    const response = await fetch(urlOf(app, '/bytes'));

    expect(response.headers.get('content-type')).toBe('application/json');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([0x00, 0xff]);
  });

  it('[B37] under text/event-stream string chunks are wrapped in data:, Uint8Array chunks and toSSE() values are not', async () => {
    const app = listen(
      new Elysia().get('/sse', ({ set }) => {
        set.headers['content-type'] = 'text/event-stream';

        return (async function* () {
          yield 'plain';
          yield encoder.encode(': raw\n\n');
          yield sse({ data: 'a\nb', event: 'e', id: '7', retry: 10 });
        })();
      }),
    );

    const response = await fetch(urlOf(app, '/sse'));

    expect(response.headers.get('content-type')).toBe('text/event-stream');
    expect(await response.text()).toBe('data: plain\n\n: raw\n\nid: 7\nevent: e\nretry: 10\ndata: a\ndata: b\n\n');
  });

  it('[B37] sse() has no comment field: a comment is dropped', () => {
    const value = sse({ data: 'x', comment: 'ignored' } as never) as unknown as { toSSE(): string };

    expect(value.toSSE()).toBe('data: x\n\n');
  });

  it('[B37] sse() refuses an id with a newline, at toSSE() time', () => {
    const value = sse({ data: 'x', id: 'a\nb' }) as unknown as { toSSE(): string };

    expect(() => value.toSSE()).toThrow(TypeError);
  });

  it('[B37] a throw inside the generator after the first chunk is console.warn-ed and the partial body kept', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const app = listen(
        new Elysia().get('/boom', () =>
          (async function* () {
            yield 'partial';
            throw new Error('mid-stream');
          })(),
        ),
      );

      const response = await fetch(urlOf(app, '/boom'));

      expect(response.status).toBe(200);
      expect(await response.text()).toBe('partial');
      expect(warn).toHaveBeenCalledTimes(1);
      expect((warn.mock.calls[0]![0] as Error).message).toBe('mid-stream');
    } finally {
      warn.mockRestore();
    }
  });

  it('[B37] Elysia awaits the first chunk before it answers: no headers while the generator has yielded nothing', async () => {
    const latch = deferred();
    const app = listen(
      new Elysia().get('/late', () =>
        (async function* () {
          await latch.promise;
          yield 'late';
        })(),
      ),
    );

    let answered = false;
    const pending = fetch(urlOf(app, '/late')).then((response) => {
      answered = true;

      return response;
    });

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(answered).toBe(false);

    latch.resolve();

    expect(await (await pending).text()).toBe('late');
  });

  it('[B37] an empty first chunk does not send the headers early: Bun itself waits for the first byte', async () => {
    const latch = deferred();
    const app = listen(
      new Elysia().get('/primed', () =>
        (async function* () {
          yield new Uint8Array(0);
          await latch.promise;
          yield 'late';
        })(),
      ),
    );

    let answered = false;
    const pending = fetch(urlOf(app, '/primed')).then((response) => {
      answered = true;

      return response;
    });

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(answered).toBe(false);

    latch.resolve();

    expect(await (await pending).text()).toBe('late');
  });

  it('[B37] plain Bun.serve with a ReadableStream body also holds the headers until the first byte', async () => {
    const latch = deferred();
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream({
            async pull(controller) {
              await latch.promise;
              controller.enqueue(encoder.encode('late'));
              controller.close();
            },
          }),
        ),
    });

    try {
      let answered = false;
      const pending = fetch(server.url).then((response) => {
        answered = true;

        return response;
      });

      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(answered).toBe(false);

      latch.resolve();

      expect(await (await pending).text()).toBe('late');
    } finally {
      latch.resolve();
      await server.stop(true);
    }
  });

  it("[B37] a client abort fires request.signal, but return() waits behind a pending next(), so the generator's finally does not run", async () => {
    const latch = deferred();
    let signalled = false;
    let cleaned = false;
    const app = listen(
      new Elysia().get('/long', ({ request }) => {
        request.signal.addEventListener('abort', () => {
          signalled = true;
        });

        return (async function* () {
          try {
            yield 'connected';
            await latch.promise;
          } finally {
            cleaned = true;
          }
        })();
      }),
    );

    const controller = new AbortController();
    const response = await fetch(urlOf(app, '/long'), { signal: controller.signal });
    const reader = response.body!.getReader();

    await reader.read();
    controller.abort();
    await reader.cancel().catch(() => undefined);
    await waitUntil(() => signalled);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(cleaned).toBe(false);

    latch.resolve();
    await waitUntil(() => cleaned);
  });
});
