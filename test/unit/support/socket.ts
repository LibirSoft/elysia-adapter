import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dirs: string[] = [];

export function socketPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'elysia-adapter-'));

  dirs.push(dir);

  return join(dir, 'app.sock');
}

export function removeSocketDirs(): void {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}
