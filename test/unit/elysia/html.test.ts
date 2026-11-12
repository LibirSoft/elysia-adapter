import { afterEach, describe, expect, it } from 'bun:test';
import { Elysia } from 'elysia';
import page from './fixtures/page.html';
import { listen, stopAll, urlOf } from './helpers';

afterEach(stopAll);

describe('Elysia 1.4.32 HTML bundles', () => {
  it('[B30] app.get(path, bundle) is served as HTML only when registered before any pipeline hook', async () => {
    const app = listen(
      new Elysia()
        .onError(() => new Response('error', { status: 500 }))
        .get('/before', page)
        .derive({ as: 'global' }, () => ({}))
        .get('/after', page),
    );

    const before = await fetch(urlOf(app, '/before'));
    const after = await fetch(urlOf(app, '/after'));
    const slashed = await fetch(urlOf(app, '/before/'));

    expect(before.headers.get('content-type')).toStartWith('text/html');
    expect(await before.text()).toContain('fixture page');
    expect(after.status).toBe(200);
    expect(after.headers.get('content-type')).toStartWith('application/json');
    expect(await after.text()).toBe('{}');
    expect(slashed.headers.get('content-type')).toStartWith('application/json');
  });
});
