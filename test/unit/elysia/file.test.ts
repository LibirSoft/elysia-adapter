import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Elysia, file, NotFoundError } from 'elysia';
import { listen, stopAll, urlOf } from './helpers';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'elysia-file-fact-'));
  writeFileSync(join(dir, 'hello.txt'), 'hello');
  writeFileSync(join(dir, 'noext'), 'noext');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

afterEach(stopAll);

async function rawGet(port: number, target: string): Promise<{ status: number; head: string; body: string }> {
  const chunks: Buffer[] = [];

  await new Promise<void>((resolve, reject) => {
    Bun.connect({
      hostname: '127.0.0.1',
      port,
      socket: {
        open(socket) {
          socket.write(`GET ${target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
        },
        data(_socket, data) {
          chunks.push(Buffer.from(data));
        },
        close() {
          resolve();
        },
        error(_socket, error) {
          reject(error);
        },
      },
    }).catch(reject);
  });

  const raw = Buffer.concat(chunks).toString();
  const split = raw.indexOf('\r\n\r\n');

  return { status: Number(raw.split(' ')[1]), head: raw.slice(0, split), body: raw.slice(split + 4) };
}

describe('Elysia 1.4.32 files and static paths', () => {
  it('[B38] file(path) is served with the type of its extension; no extension is application/octet-stream', async () => {
    const app = listen(new Elysia().get('/f/*', ({ params }) => file(join(dir, params['*']))));

    const text = await fetch(urlOf(app, '/f/hello.txt'));
    const bare = await fetch(urlOf(app, '/f/noext'));

    expect(text.status).toBe(200);
    expect(text.headers.get('content-type')).toStartWith('text/plain');
    expect(await text.text()).toBe('hello');
    expect(bare.status).toBe(200);
    expect(bare.headers.get('content-type')).toBe('application/octet-stream');
    expect(await bare.text()).toBe('noext');
  });

  it('[B38] file(path) of a missing file bypasses onError and ends in a 500 HTML error page', async () => {
    const child = Bun.spawn(['bun', join(import.meta.dir, 'fixtures', 'missing-file-server.ts')], {
      cwd: join(import.meta.dir, '..', '..', '..'),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);

    await child.exited;

    const result = JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}');

    expect(result.status).toBe(500);
    expect(result.type).toStartWith('text/html');
    expect(result.hooked).toEqual([]);
    expect(stderr).toContain('ENOENT');
  });

  it('[B38] NotFoundError thrown from a handler reaches onError as NOT_FOUND with the route pattern kept', async () => {
    const app = listen(
      new Elysia()
        .onError(({ code, path, route }) => Response.json({ code, path, route }, { status: 404 }))
        .get('/s/*', () => {
          throw new NotFoundError();
        }),
    );

    const response = await fetch(urlOf(app, '/s/missing.txt'));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: 'NOT_FOUND', path: '/s/missing.txt', route: '/s/*' });
  });

  it('[B38a] context.path is the raw request path: escapes, malformed ones and NUL stay encoded, the query is cut', async () => {
    const app = listen(new Elysia().get('/s/*', ({ path }) => path));
    const port = app.server!.port!;
    const targets = [
      '/s/sub%2Ffile.txt',
      '/s/caf%C3%A9',
      '/s/%252e',
      '/s/%zz.txt',
      '/s/100%.txt',
      '/s/%e0%a4%a.txt',
      '/s/a%00.txt',
      '/s/..%2fx',
    ];

    for (const target of targets) {
      const response = await rawGet(port, target);

      expect([target, response.status, response.body]).toEqual([target, 200, target]);
    }

    expect((await rawGet(port, '/s/a?q=1')).body).toBe('/s/a');
  });
});
