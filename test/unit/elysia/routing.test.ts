import { afterEach, describe, expect, it } from 'bun:test';
import { Elysia } from 'elysia';
import { listen, stopAll, urlOf } from './helpers';

afterEach(stopAll);

describe('Elysia 1.4.32 routing', () => {
  it('[B26] with the default standardHostname a host shorter than four characters breaks fetch-routed paths', async () => {
    const standard = new Elysia().get('/w/*', () => 'wild');
    const relaxed = new Elysia({ handler: { standardHostname: false } }).get('/w/*', () => 'wild');

    expect((await standard.handle(new Request('http://x/w/a'))).status).toBe(404);
    expect((await standard.handle(new Request('http://localhost/w/a'))).status).toBe(200);
    expect((await relaxed.handle(new Request('http://x/w/a'))).status).toBe(200);
  });

  it('[B27] path parameters under listen() are decoded once, keep %2F, and wildcards stay raw', async () => {
    const app = listen(
      new Elysia({ handler: { standardHostname: false } })
        .get('/p/:value', ({ params }) => Response.json({ value: params.value }))
        .get('/w/*', ({ params }) => Response.json({ value: params['*'] })),
    );
    const param = async (raw: string) =>
      ((await (await fetch(urlOf(app, `/p/${raw}`))).json()) as { value: string }).value;
    const wild = async (raw: string) =>
      ((await (await fetch(urlOf(app, `/w/${raw}`))).json()) as { value: string }).value;

    expect(await param('caf%C3%A9%20x')).toBe('café x');
    expect(await param('%2541')).toBe('%41');
    expect(await param('a%2Fb')).toBe('a%2Fb');
    expect(await param('%zz')).toBe('�');
    expect(await param('a%00b')).toBe('a\u0000b');
    expect(await wild('sub%2Ffile.txt')).toBe('sub%2Ffile.txt');
    expect(await wild('%zz.txt')).toBe('%zz.txt');
  });
});
