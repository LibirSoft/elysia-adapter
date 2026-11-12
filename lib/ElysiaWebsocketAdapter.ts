import { AsenaWebsocketAdapter } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import { notImplemented } from './utils/notImplemented';

export class ElysiaWebsocketAdapter extends AsenaWebsocketAdapter {
  public override readonly name: string = 'ElysiaWebsocketAdapter';

  public constructor(logger: ServerLogger) {
    super(logger);
  }

  public registerWebSocket(): void {
    notImplemented('ElysiaWebsocketAdapter.registerWebSocket', 'WP-11');
  }

  public prepareWebSocket(): void {
    notImplemented('ElysiaWebsocketAdapter.prepareWebSocket', 'WP-11');
  }

  public startWebsocket(): void {
    notImplemented('ElysiaWebsocketAdapter.startWebsocket', 'WP-11');
  }
}
