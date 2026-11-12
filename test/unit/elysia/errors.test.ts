import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';

describe('Elysia 1.4.32 uncaught errors', () => {
  it('[B42] a thrown null and a throwing onError hook end in Bun’s HTML error page with status 500, dumped on stderr', async () => {
    const child = Bun.spawn(['bun', join(import.meta.dir, 'fixtures', 'uncaught-server.ts')], {
      cwd: join(import.meta.dir, '..', '..', '..'),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);

    await child.exited;

    const results = JSON.parse(stdout.trim().split('\n').at(-1) ?? '{}') as Record<
      string,
      { status: number; type: string | null }
    >;

    expect(results['/null'].status).toBe(500);
    expect(results['/null'].type).toStartWith('text/html');
    expect(results['/hook-throws'].status).toBe(500);
    expect(results['/hook-throws'].type).toStartWith('text/html');
    expect(results['/error'].status).toBe(418);
    expect(stderr).toContain('hook failed');
  });
});
