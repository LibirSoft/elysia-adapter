import { describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareLedger, evidenceExistsIn, loadLedger, parseJunit } from './support/ledger';

const ROOT = join(import.meta.dir, '..');
const TIMEOUT_MS = 600_000;
const KILL_AFTER_MS = TIMEOUT_MS - 15_000;

async function runConformance(): Promise<{ xml: string; tail: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'elysia-ledger-'));
  const report = join(dir, 'junit.xml');

  try {
    const child = Bun.spawn(
      ['bun', 'test', 'test/conformance.test.ts', '--reporter=junit', `--reporter-outfile=${report}`],
      { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' },
    );
    const killer = setTimeout(() => child.kill(), KILL_AFTER_MS);
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);

    await child.exited;
    clearTimeout(killer);

    const tail = `${stdout}\n${stderr}`.split('\n').slice(-40).join('\n');

    return { xml: existsSync(report) ? readFileSync(report, 'utf8') : '', tail };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('conformance ledger', () => {
  it(
    'every registered scenario ends in the state the ledger records',
    async () => {
      const { xml, tail } = await runConformance();
      const cases = parseJunit(xml);

      if (cases.length === 0) {
        throw new Error(`the conformance run produced no junit report; last output:\n${tail}`);
      }

      const result = compareLedger(cases, loadLedger(join(import.meta.dir, 'ledger')), {
        evidenceExists: evidenceExistsIn(ROOT),
      });

      if (result.pendingPassing.length > 0) {
        console.info(`pending scenarios that now pass: ${result.pendingPassing.join(', ')}`);
      }

      console.info(
        `slowest scenarios: ${result.slowest.map((c) => `${c.id} ${(c.time * 1000).toFixed(0)} ms`).join(', ')}`,
      );

      expect(result.errors).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
