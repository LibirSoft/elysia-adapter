import { AsenaWebsocketAdapter, type WebsocketRouteParams } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import type { WSOptions } from '@asenajs/asena/web-socket';
import type { Server } from 'bun';
import type { Elysia } from 'elysia';
import type { Context } from './defaults/Context';
import type { FeatureDeps } from './pipeline/deps';
import { notImplemented } from './utils/notImplemented';

export class ElysiaWebsocketAdapter extends AsenaWebsocketAdapter {
  public override readonly name: string = 'ElysiaWebsocketAdapter';

  public constructor(logger: ServerLogger) {
    super(logger);
  }

  public registerWebSocket(): void {
    notImplemented('ElysiaWebsocketAdapter.registerWebSocket', 'WP-11');
  }

  public prepareWebSocket(_wsOptions?: WSOptions): Promise<void> | void {
    notImplemented('ElysiaWebsocketAdapter.prepareWebSocket', 'WP-11');
  }

  public mount(_app: Elysia, _routes: readonly WebsocketRouteParams<Context>[], _deps: FeatureDeps): void {
    notImplemented('ElysiaWebsocketAdapter.mount', 'WP-11');
  }

  public listenOptions(): Record<string, unknown> {
    return notImplemented('ElysiaWebsocketAdapter.listenOptions', 'WP-11');
  }

  public startWebsocket(_server: Server<any>): Promise<void> | void {
    notImplemented('ElysiaWebsocketAdapter.startWebsocket', 'WP-11');
  }

  public override shutdown(_timeoutMs?: number): Promise<void> {
    return Promise.resolve();
  }
}
