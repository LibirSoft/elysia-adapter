import { afterEach, describe, expect, it } from 'bun:test';
import type { AsenaServeOptions } from '@asenajs/asena/adapter';
import { ElysiaAdapter } from '../../lib/ElysiaAdapter';

const adapters: ElysiaAdapter[] = [];

function createAdapter(): ElysiaAdapter {
  const adapter = new ElysiaAdapter({ logger: { ...console, info: () => {}, log: () => {} } as never });

  adapter.setPort(0);
  adapters.push(adapter);

  return adapter;
}

async function isServing(url: string): Promise<boolean> {
  try {
    await fetch(url);

    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  for (const adapter of adapters.splice(0)) await adapter.stop(true);
});

describe('ElysiaAdapter start() / stop()', () => {
  it('stops the server again after a restart', async () => {
    const adapter = createAdapter();

    await adapter.start();
    await adapter.stop(true);

    const server = await adapter.start();
    const url = server.url.href;

    expect(await isServing(url)).toBe(true);

    await adapter.stop(true);

    expect(await isServing(url)).toBe(false);
  });

  it('stops a server whose start() was still resolving serve options when stop() was called', async () => {
    const adapter = createAdapter();
    let release!: (options: AsenaServeOptions) => void;

    adapter.serveOptions(() => new Promise<AsenaServeOptions>((resolve) => (release = resolve)));

    const starting = adapter.start();
    const stopping = adapter.stop(true);

    release({ serveOptions: {} } as AsenaServeOptions);

    const server = await starting;

    await stopping;

    expect(await isServing(server.url.href)).toBe(false);
  });

  it('stops a start() that was queued behind an earlier stop() when stop() is called again', async () => {
    const adapter = createAdapter();

    await adapter.start();

    const firstStop = adapter.stop(true);
    const starting = adapter.start();
    const secondStop = adapter.stop(true);

    await firstStop;
    await secondStop;

    const server = await starting;

    expect(await isServing(server.url.href)).toBe(false);
    expect(adapter.app).toBeUndefined();
  });

  it('refuses a second start() queued behind the same stop()', async () => {
    const adapter = createAdapter();

    await adapter.start();

    const stopping = adapter.stop(true);
    const starting = adapter.start();

    await expect(adapter.start()).rejects.toThrow('already started');
    await stopping;

    const server = await starting;

    expect(await isServing(server.url.href)).toBe(true);
  });

  it('refuses a second start() while the first server is running', async () => {
    const adapter = createAdapter();
    const server = await adapter.start();

    await expect(adapter.start()).rejects.toThrow('already started');
    expect(await isServing(server.url.href)).toBe(true);
  });

  it('shares one stop between concurrent stop() calls and stays idempotent afterwards', async () => {
    const adapter = createAdapter();
    const server = await adapter.start();

    await Promise.all([adapter.stop(true), adapter.stop(true)]);
    await adapter.stop(true);

    expect(await isServing(server.url.href)).toBe(false);
    expect(adapter.app).toBeUndefined();
  });
});
