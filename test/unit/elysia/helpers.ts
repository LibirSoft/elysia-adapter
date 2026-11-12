import type { Elysia } from 'elysia';
import { removeSocketDirs } from '../support/socket';

export { socketPath } from '../support/socket';

type AnyElysia = Elysia<any, any, any, any, any, any, any>;

const started: AnyElysia[] = [];

export function listen<A extends AnyElysia>(app: A, options: Record<string, unknown> = {}): A {
  app.listen({ port: 0, ...options } as never);
  started.push(app);

  return app;
}

export function urlOf(app: AnyElysia, path: string): string {
  return new URL(path, app.server!.url).href;
}

export async function stopAll(): Promise<void> {
  for (const app of started.splice(0)) {
    if (app.server) await app.stop(true);
  }

  removeSocketDirs();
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
