import { AsenaWebsocketAdapter, type WebsocketRouteParams } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import {
  AsenaSocket,
  AsenaWebSocketServer,
  type AsenaWebSocketService,
  BunLocalTransport,
  type WSOptions,
} from '@asenajs/asena/web-socket';
import type { Server } from 'bun';
import { Elysia } from 'elysia';
import type { Context } from './defaults/Context';
import type { FeatureDeps } from './pipeline/deps';
import { normalizeLeadingSlash } from './utils/paths';
import {
  type BunWebsocketOptions,
  prepareWebsocketOptions,
  rawOf,
  type RawSocket,
  restoreTextFrame,
} from './websocket';

type Service = AsenaWebSocketService<unknown>;

type ServiceHook = 'onOpenInternal' | 'onMessage' | 'onDrain' | 'onCloseInternal' | 'onPing' | 'onPong';

type Callable = (socket: AsenaSocket<unknown>, ...args: unknown[]) => unknown;

const SHUTDOWN_TIMEOUT_MS = 5000;

export class ElysiaWebsocketAdapter extends AsenaWebsocketAdapter {
  public override readonly name: string = 'ElysiaWebsocketAdapter';

  private readonly sockets = new Map<string, AsenaSocket<unknown>>();

  private listen: BunWebsocketOptions = { sendPings: false };

  private heartbeatInterval?: number;

  public constructor(logger: ServerLogger) {
    super(logger);
  }

  public registerWebSocket(websocket: Service): void {
    if (!websocket?.namespace) {
      throw new Error('ElysiaWebsocketAdapter: a WebSocket service needs a namespace');
    }

    this.websockets ??= new Map();
    this.websockets.set(websocket.namespace, websocket);
  }

  public prepareWebSocket(wsOptions?: WSOptions): Promise<void> | void {
    const prepared = prepareWebsocketOptions(wsOptions);

    this.listen = prepared.listen;
    this.heartbeatInterval = prepared.heartbeatInterval;
  }

  public mount(app: Elysia, routes: readonly WebsocketRouteParams<Context>[], deps: FeatureDeps): void {
    this.websockets = new Map();

    for (const route of routes) {
      const service = route.websocketService as Service;
      const path = normalizeLeadingSlash(route.path);
      const plugin = new Elysia();

      this.registerWebSocket(service);

      for (const hook of deps.entryHooks(route.middlewares ?? [])) plugin.derive(hook as never);

      app.use(
        plugin.ws(path, {
          open: (ws) => this.open(service, rawOf(ws)),
          message: (ws, message) => this.dispatch(service, rawOf(ws), 'onMessage', restoreTextFrame(message)),
          drain: (ws) => this.dispatch(service, rawOf(ws), 'onDrain'),
          close: (ws, code, reason) => this.close(service, rawOf(ws), code, reason),
          ping: (ws: unknown) => this.dispatch(service, rawOf(ws), 'onPing', Buffer.alloc(0)),
          pong: (ws: unknown) => this.dispatch(service, rawOf(ws), 'onPong', Buffer.alloc(0)),
        }),
      );
    }
  }

  public listenOptions(): BunWebsocketOptions {
    return { ...this.listen };
  }

  public async startWebsocket(server: Server<unknown>): Promise<void> {
    if (!this.websockets || this.websockets.size === 0) return;

    this._transport ??= new BunLocalTransport();
    await this._transport.init?.(server as Parameters<NonNullable<typeof this._transport.init>>[0]);

    if (typeof this._transport.publishRemote !== 'function') {
      this.logger.warn(
        'ElysiaWebsocketAdapter: the WebSocket transport does not implement publishRemote(); socket.publish() falls back ' +
          'to transport.publish(), which also delivers to the publishing socket',
      );
    }

    const shared = new AsenaWebSocketServer(this._transport);

    for (const websocket of this.websockets.values()) websocket.server = shared;
  }

  public override async shutdown(timeoutMs = SHUTDOWN_TIMEOUT_MS): Promise<void> {
    for (const socket of this.sockets.values()) {
      try {
        socket.close(1001, 'Server shutting down');
      } catch (error) {
        this.logger.error('ElysiaWebsocketAdapter: closing a socket during shutdown failed', { error });
      }
    }

    this.sockets.clear();
    this.clearAllHeartbeats();
    await this.destroyTransport(timeoutMs);
  }

  private async destroyTransport(timeoutMs: number): Promise<void> {
    const transport = this._transport;

    if (typeof transport?.destroy !== 'function') return;

    let timer: Timer | undefined;

    try {
      await Promise.race([
        transport.destroy(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`WebSocket transport destroy() did not settle within ${timeoutMs}ms`)),
            timeoutMs,
          );
        }),
      ]);
    } catch (error) {
      this.logger.error('ElysiaWebsocketAdapter: transport teardown failed', { error });
    } finally {
      clearTimeout(timer);
    }
  }

  private socketOf(service: Service, raw: RawSocket): AsenaSocket<unknown> {
    let socket = this.sockets.get(raw.data.id);

    if (!socket) {
      socket = new AsenaSocket(raw, service.namespace, this._transport);
      this.sockets.set(raw.data.id, socket);
    }

    return socket;
  }

  private async open(service: Service, raw: RawSocket): Promise<void> {
    this.socketOf(service, raw);

    if (this.heartbeatInterval) this.startHeartbeat(raw, this.heartbeatInterval);

    await this.dispatch(service, raw, 'onOpenInternal');
  }

  private async close(service: Service, raw: RawSocket, code: number, reason: string): Promise<void> {
    this.stopHeartbeat(raw.data.id);
    await this.dispatch(service, raw, 'onCloseInternal', code, reason);
    this.sockets.delete(raw.data.id);
  }

  private async dispatch(service: Service, raw: RawSocket, hook: ServiceHook, ...args: unknown[]): Promise<void> {
    const handler = (service as unknown as Partial<Record<ServiceHook, Callable>>)[hook];

    if (typeof handler !== 'function') return;

    try {
      await handler.call(service, this.socketOf(service, raw), ...args);
    } catch (error) {
      this.logger.error(`ElysiaWebsocketAdapter: ${hook} failed on ${service.namespace}`, {
        error,
        socketId: raw.data.id,
      });
    }
  }
}
