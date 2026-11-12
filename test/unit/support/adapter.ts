import type { AsenaHandler, BaseMiddleware, RouteParams } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import type { HttpMethod } from '@asenajs/asena/web-types';
import { ElysiaAdapter } from '../../../lib/ElysiaAdapter';
import { removeSocketDirs } from './socket';

export interface LogEntry {
  level: string;
  message: string;
  meta?: any;
}

export function recordingLogger(): { logger: ServerLogger; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const push = (level: string) => (message: string, meta?: any) => {
    entries.push({ level, message, meta });
  };

  return {
    entries,
    logger: { info: push('info'), warn: push('warn'), error: push('error'), debug: push('debug'), profile: () => {} },
  };
}

const running: ElysiaAdapter[] = [];

export interface Started {
  adapter: ElysiaAdapter;
  url(path: string): string;
  fetch(path: string, init?: RequestInit): Promise<Response>;
}

export function route(
  method: string,
  path: string,
  handler: AsenaHandler<any>,
  extra: Partial<RouteParams<any, any>> = {},
): RouteParams<any, any> {
  return {
    method: method.toLowerCase() as HttpMethod,
    path,
    middlewares: [],
    handler,
    staticServe: undefined,
    validator: undefined,
    ...extra,
  };
}

export function middleware(handle: BaseMiddleware['handle'], override = false): BaseMiddleware {
  return { handle, override };
}

export async function startAdapter(
  setup: (adapter: ElysiaAdapter) => void | Promise<void>,
  logger: ServerLogger = recordingLogger().logger,
): Promise<Started> {
  const adapter = new ElysiaAdapter({ logger });

  adapter.setPort(0);
  await setup(adapter);
  trackAdapter(adapter);

  const server = await adapter.start();
  const base = server.url.href.replace(/\/$/, '');

  return {
    adapter,
    url: (path) => `${base}${path}`,
    fetch: (path, init) => fetch(`${base}${path}`, init),
  };
}

export function trackAdapter<A extends ElysiaAdapter>(adapter: A): A {
  running.push(adapter);

  return adapter;
}

export async function stopAdapters(): Promise<void> {
  for (const adapter of running.splice(0)) await adapter.stop(true);

  removeSocketDirs();
}
