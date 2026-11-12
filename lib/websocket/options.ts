import type { WSOptions } from '@asenajs/asena/web-socket';

export interface BunWebsocketOptions {
  sendPings: boolean;
  maxPayloadLength?: number;
  backpressureLimit?: number;
  closeOnBackpressureLimit?: boolean;
  idleTimeout?: number;
  publishToSelf?: boolean;
  perMessageDeflate?: WSOptions['perMessageDeflate'];
}

export interface PreparedWebsocketOptions {
  listen: BunWebsocketOptions;
  heartbeatInterval?: number;
}

export function prepareWebsocketOptions(options: WSOptions = {}): PreparedWebsocketOptions {
  const strategy = options.sendPingStrategy ?? 'adapter';
  const listen: BunWebsocketOptions = {
    sendPings: strategy === 'native',
    maxPayloadLength: options.maxPayloadLimit,
    backpressureLimit: options.backpressureLimit,
    closeOnBackpressureLimit: options.closeOnBackpressureLimit,
    idleTimeout: options.idleTimeout,
    publishToSelf: options.publishToSelf,
    perMessageDeflate: options.perMessageDeflate,
  };

  for (const key of Object.keys(listen) as (keyof BunWebsocketOptions)[]) {
    if (listen[key] === undefined) delete listen[key];
  }

  return {
    listen,
    heartbeatInterval: strategy === 'adapter' ? options.heartbeatInterval : undefined,
  };
}
