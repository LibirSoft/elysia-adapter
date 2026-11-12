import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Elysia, file } from 'elysia';

const hooked: unknown[] = [];
const app = new Elysia()
  .onError(({ code }) => {
    hooked.push(code);

    return new Response('hook', { status: 599 });
  })
  .get('/missing', () => file(join(tmpdir(), `elysia-missing-${crypto.randomUUID()}.txt`)))
  .listen({ port: 0 });

const response = await fetch(new URL('/missing', app.server!.url));
const result = { status: response.status, type: response.headers.get('content-type'), hooked };

await response.arrayBuffer();
await app.stop(true);
console.log(JSON.stringify(result));
