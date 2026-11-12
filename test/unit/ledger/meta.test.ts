import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLedger } from '../../support/ledger';

const ROOT = join(import.meta.dir, '..', '..', '..');

function installedVersion(name: string): string {
  return JSON.parse(readFileSync(join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;
}

describe('test/ledger/meta.json', () => {
  it('records the Bun, core, Elysia and TypeBox versions the ledger was measured against', () => {
    const { meta } = loadLedger(join(ROOT, 'test', 'ledger'));

    expect(meta.versions).toEqual({
      bun: Bun.version,
      '@asenajs/asena': installedVersion('@asenajs/asena'),
      elysia: installedVersion('elysia'),
      '@sinclair/typebox': installedVersion('@sinclair/typebox'),
    });
  });
});
