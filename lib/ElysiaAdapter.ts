import {
  AsenaAdapter,
  type AsenaServeOptions,
  type AsenaStartOptions,
  type BaseMiddleware,
  type ErrorHandler,
  type NotFoundHandler,
  type RouteParams,
  type WebsocketRouteParams,
} from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import type { GlobalMiddlewareRouteConfig } from '@asenajs/asena/server/config';
import type { Server } from 'bun';
import { Elysia } from 'elysia';
import type { Context } from './defaults/Context';
import { ElysiaWebsocketAdapter } from './ElysiaWebsocketAdapter';
import { createErrorGlue, createHandlerGlue } from './pipeline';
import type { ElysiaAdapterOptions } from './types/ElysiaAdapterOptions';
import type { ValidationSchema } from './types/ValidationSchema';
import { notImplemented } from './utils/notImplemented';

interface HtmlRoute {
  path: string;
  bundle: unknown;
}

interface GlobalMiddlewareEntry {
  middleware: BaseMiddleware<Context>;
  config?: GlobalMiddlewareRouteConfig;
}

type ServeOptionsProvider = () => Promise<AsenaServeOptions> | AsenaServeOptions;

export class ElysiaAdapter extends AsenaAdapter<Context, ValidationSchema> {
  public override readonly name: string = 'ElysiaAdapter';

  private readonly routes: RouteParams<Context, ValidationSchema>[] = [];

  private readonly htmlRoutes: HtmlRoute[] = [];

  private readonly globalMiddlewares: GlobalMiddlewareEntry[] = [];

  protected errorHandler?: ErrorHandler<Context>;

  protected notFoundHandler?: NotFoundHandler<Context>;

  private serveOptionsProvider?: ServeOptionsProvider;

  private _app?: Elysia;

  private stopping?: Promise<void>;

  public constructor(options: ElysiaAdapterOptions = {}) {
    const logger: ServerLogger = options.logger ?? console;

    super(logger, options.websocketAdapter ?? new ElysiaWebsocketAdapter(logger));
  }

  public get app(): Elysia | undefined {
    return this._app;
  }

  public setPort(port: number): void {
    this.port = port;
  }

  public use(middleware: BaseMiddleware<Context>, config?: GlobalMiddlewareRouteConfig): void {
    this.globalMiddlewares.push({ middleware, config });
  }

  public registerRoute(params: RouteParams<Context, ValidationSchema>): void {
    this.routes.push(params);
  }

  public registerHTMLRoute(path: string, htmlBundle: unknown): void {
    this.htmlRoutes.push({ path, bundle: htmlBundle });
  }

  public registerWebsocketRoute(_params: WebsocketRouteParams<Context>): void {
    notImplemented('ElysiaAdapter.registerWebsocketRoute', 'WP-11');
  }

  public onError(errorHandler: ErrorHandler<Context>): void {
    this.errorHandler = errorHandler;
  }

  public onNotFound(notFoundHandler: NotFoundHandler<Context>): void {
    this.notFoundHandler = notFoundHandler;
  }

  public serveOptions(options: ServeOptionsProvider): void {
    this.serveOptionsProvider = options;
  }

  public async start(options?: AsenaStartOptions): Promise<Server<any>> {
    const resolved = this.serveOptionsProvider ? await this.serveOptionsProvider() : undefined;
    const app = new Elysia({ handler: { standardHostname: false } });

    app.onError(createErrorGlue(this.logger));

    for (const { path, bundle } of this.htmlRoutes) {
      app.get(path, bundle as never);
    }

    for (const route of this.routes) {
      app.route(route.method.toUpperCase(), route.path, createHandlerGlue(route.handler, route.contextClass));
    }

    const { hostname, port, ...serveOptions } = resolved?.serveOptions ?? {};
    const address = options?.unix ? { unix: options.unix } : { hostname, port: port ?? this.port };

    app.listen({ ...serveOptions, ...address } as Parameters<typeof app.listen>[0]);
    this._app = app;

    return app.server;
  }

  public async stop(closeActiveConnections = true): Promise<void> {
    if (!this._app) return;

    this.stopping ??= this._app.stop(closeActiveConnections).then(() => undefined);

    await this.stopping;
  }
}
