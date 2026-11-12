import { afterEach, describe, expect, it } from 'bun:test';
import { takeStream } from '../../../lib/stream';
import { recordingLogger, route, startAdapter, stopAdapters } from '../support/adapter';

afterEach(stopAdapters);

describe('seams for the feature stages', () => {
  it('takeStream finds no stream in a plain value, so plain handlers are unaffected', () => {
    expect(takeStream(new Response('x'))).toBeUndefined();
    expect(takeStream(undefined)).toBeUndefined();
  });

  it('starts silently when only implemented parts are registered', async () => {
    const { logger, entries } = recordingLogger();

    await startAdapter((adapter) => {
      adapter.registerRoute(route('GET', '/plain', (ctx) => ctx.send('x')));
    }, logger);

    expect(entries.filter((entry) => entry.level === 'warn' || entry.level === 'error')).toEqual([]);
  });
});
