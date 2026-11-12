import { afterEach, describe, expect, it } from 'bun:test';
import type { RouteParams } from '@asenajs/asena/adapter';
import { ElysiaAdapter } from '../../lib/ElysiaAdapter';

const adapters: ElysiaAdapter[] = [];

function createAdapter(): { adapter: ElysiaAdapter; warnings: string[] } {
  const warnings: string[] = [];
  const adapter = new ElysiaAdapter({
    logger: { ...console, info: () => {}, log: () => {}, warn: (message: string) => warnings.push(message) } as never,
  });

  adapter.setPort(0);
  adapters.push(adapter);

  return { adapter, warnings };
}

function route(overrides: Partial<RouteParams<any, any>> = {}): RouteParams<any, any> {
  return {
    method: 'get',
    path: '/plain',
    middlewares: [],
    handler: () => new Response('ok'),
    staticServe: undefined,
    validator: undefined,
    ...overrides,
  } as unknown as RouteParams<any, any>;
}

afterEach(async () => {
  for (const adapter of adapters.splice(0)) await adapter.stop(true);
});

describe('ElysiaAdapter parts the skeleton does not apply yet', () => {
  it('stays silent when nothing unapplied is registered', async () => {
    const { adapter, warnings } = createAdapter();

    adapter.registerRoute(route());
    await adapter.start();

    expect(warnings).toEqual([]);
  });

  it('warns once at start, naming every unapplied part and its work order', async () => {
    const { adapter, warnings } = createAdapter();

    adapter.use({ handle: async () => {} } as never);
    adapter.registerRoute(route({ path: '/guarded', middlewares: [{ handle: async () => {} }] as never }));
    adapter.registerRoute(route({ method: 'post' as never, path: '/checked', validator: {} as never }));
    adapter.registerRoute(route({ path: '/contract', contextContract: {} as never }));
    adapter.onError(() => undefined as never);
    adapter.onNotFound(() => undefined as never);

    await adapter.start();

    expect(warnings).toHaveLength(1);

    const [warning] = warnings;

    expect(warning).toContain('1 global middleware (WP-04)');
    expect(warning).toContain('middlewares on GET /guarded (WP-04)');
    expect(warning).toContain('validator on POST /checked (WP-06)');
    expect(warning).toContain('context contract on GET /contract (WP-06)');
    expect(warning).toContain('onError handler (WP-05)');
    expect(warning).toContain('onNotFound handler (WP-05)');
  });
});
