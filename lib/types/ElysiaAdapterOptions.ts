import type { ServerLogger } from '@asenajs/asena/logger';
import type { ElysiaWebsocketAdapter } from '../ElysiaWebsocketAdapter';

export interface ElysiaAdapterOptions {
  logger?: ServerLogger;
  websocketAdapter?: ElysiaWebsocketAdapter;
}
