import { Elysia } from 'elysia';

const app = new Elysia()
  .onError(({ path }) => {
    if (path === '/hook-throws') throw new Error('hook failed');

    return new Response('handled', { status: 418 });
  })
  .get('/null', () => {
    throw null;
  })
  .get('/hook-throws', () => {
    throw new Error('boom');
  })
  .get('/error', () => {
    throw new Error('boom');
  })
  .listen({ port: 0 });

const results: Record<string, { status: number; type: string | null }> = {};

for (const path of ['/null', '/hook-throws', '/error']) {
  const response = await fetch(new URL(path, app.server!.url));

  results[path] = { status: response.status, type: response.headers.get('content-type') };
  await response.arrayBuffer();
}

await app.stop(true);
console.log(JSON.stringify(results));
