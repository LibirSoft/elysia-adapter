import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BaseMiddleware, ErrorHandler } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import { AsenaWebSocketService, type WebSocketTransport, type WSOptions } from '@asenajs/asena/web-socket';
import { openWs, type TestSocket } from '@asenajs/adapter-conformance/helpers';
import { ElysiaAdapter } from '../../../lib/ElysiaAdapter';
import { ElysiaWebsocketAdapter } from '../../../lib/ElysiaWebsocketAdapter';
import { recordingLogger } from '../support/adapter';

export interface Mounted {
  service: AsenaWebSocketService<any>;
  path?: string;
  middlewares?: BaseMiddleware<any>[];
}

export interface WsSetup {
  mounts: Mounted[];
  wsOptions?: WSOptions;
  transport?: WebSocketTransport;
  logger?: ServerLogger;
  unix?: boolean;
  errorHandler?: ErrorHandler<any>;
}

export interface StartedWs {
  adapter: ElysiaAdapter;
  websocketAdapter: ElysiaWebsocketAdapter;
  unix?: string;
  wsUrl(path: string): string;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  connect(path: string, options?: Parameters<typeof openWs>[1]): Promise<TestSocket>;
}

const adapters: ElysiaAdapter[] = [];
const clients: TestSocket[] = [];
const dirs: string[] = [];

export function namespaced<S extends AsenaWebSocketService<any>>(service: S, namespace: string): S {
  service.namespace = namespace;

  return service;
}

export async function startWs(setup: WsSetup): Promise<StartedWs> {
  const logger = setup.logger ?? recordingLogger().logger;
  const websocketAdapter = new ElysiaWebsocketAdapter(logger);
  const adapter = new ElysiaAdapter({ logger, websocketAdapter });

  if (setup.transport) websocketAdapter.transport = setup.transport;
  if (setup.wsOptions) adapter.serveOptions(() => ({ wsOptions: setup.wsOptions }));
  if (setup.errorHandler) adapter.onError(setup.errorHandler);

  for (const { service, path, middlewares } of setup.mounts) {
    adapter.registerWebsocketRoute({
      path: path ?? service.namespace,
      middlewares: middlewares ?? [],
      websocketService: service,
    });
  }

  adapters.push(adapter);

  let unix: string | undefined;

  if (setup.unix) {
    const dir = mkdtempSync(join(tmpdir(), 'elysia-ws-'));

    dirs.push(dir);
    unix = join(dir, 'app.sock');
  } else {
    adapter.setPort(0);
  }

  const server = await adapter.start(unix ? { unix } : undefined);
  const base = unix ? 'http://localhost' : server.url.href.replace(/\/$/, '');
  const wsUrl = (path: string) => (unix ? `ws+unix://${unix}:${path}` : `${base.replace(/^http/, 'ws')}${path}`);

  return {
    adapter,
    websocketAdapter,
    unix,
    wsUrl,
    fetch: (path, init) => fetch(`${base}${path}`, { ...init, ...(unix && { unix }) }),
    connect: async (path, options) => {
      const client = await openWs(wsUrl(path), options);

      clients.push(client);

      return client;
    },
  };
}

export async function stopWs(): Promise<void> {
  for (const client of clients.splice(0)) client.raw.close();
  for (const adapter of adapters.splice(0)) await adapter.stop(true);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export const upgradeHeaders = {
  upgrade: 'websocket',
  connection: 'Upgrade',
  'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
  'sec-websocket-version': '13',
};
