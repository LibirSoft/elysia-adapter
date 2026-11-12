import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { HttpException } from '@asenajs/asena/adapter';
import { t } from 'elysia';
import * as validation from '../../../lib/validation';
import { route, startAdapter, stopAdapters } from '../support/adapter';

const restores: (() => void)[] = [];

afterEach(async () => {
  await stopAdapters();

  for (const restore of restores.splice(0)) restore();
});

describe('the legacy validator seam', () => {
  it("hands a route's validation error only to that route's translator", async () => {
    const seen: string[] = [];
    let mounted = 0;
    const spy = spyOn(validation, 'prepareLegacyValidator').mockImplementation(async () => {
      const label = mounted++ === 0 ? 'a' : 'b';

      return {
        schemas: { body: t.Object({ name: t.String() }) },
        translate: (error: unknown) => {
          seen.push(label);

          return error instanceof HttpException ? error : new HttpException(400, `translated by ${label}`);
        },
      } as never;
    });

    restores.push(() => spy.mockRestore());

    const legacy = { validator: { json: { handle: () => ({}), override: false } } as never };
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(route('POST', '/a', (ctx) => ctx.send('a'), legacy));
      adapter.registerRoute(route('POST', '/b', (ctx) => ctx.send('b'), legacy));
    });
    const response = await app.fetch('/b', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });

    expect([response.status, await response.text()]).toEqual([400, 'translated by b']);
    expect(seen).toEqual(['b']);
  });
});
