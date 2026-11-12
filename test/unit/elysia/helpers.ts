import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Elysia } from 'elysia';

type AnyElysia = Elysia<any, any, any, any, any, any, any>;

const started: AnyElysia[] = [];
const dirs: string[] = [];

export function listen<A extends AnyElysia>(app: A, options: Record<string, unknown> = {}): A {
  app.listen({ port: 0, ...options } as never);
  started.push(app);

  return app;
}

export function urlOf(app: AnyElysia, path: string): string {
  return new URL(path, app.server!.url).href;
}

export function socketPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'elysia-fact-'));

  dirs.push(dir);

  return join(dir, 'app.sock');
}

export function randomPort(): number {
  return 10000 + Math.floor(Math.random() * 22000);
}

export async function stopAll(): Promise<void> {
  for (const app of started.splice(0)) {
    if (app.server) await app.stop(true);
  }

  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export async function silenced<T>(fn: () => Promise<T>): Promise<{ result: T; logged: unknown[][] }> {
  const logged: unknown[][] = [];
  const original = console.log;

  console.log = (...args: unknown[]) => {
    logged.push(args);
  };

  try {
    return { result: await fn(), logged };
  } finally {
    console.log = original;
  }
}
