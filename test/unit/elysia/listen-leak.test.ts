import { describe, expect, it } from 'bun:test';
import { Elysia } from 'elysia';

describe('Elysia 1.4.32 listen() side effects', () => {
  it('[B16] every listen() adds a beforeExit listener that stop() leaves behind', async () => {
    const before = process.listenerCount('beforeExit');

    for (let i = 0; i < 3; i++) {
      const app = new Elysia().get('/', () => 'x');

      app.listen({ port: 0 });
      await app.stop(true);
    }

    expect(process.listenerCount('beforeExit') - before).toBe(3);
  });
});
