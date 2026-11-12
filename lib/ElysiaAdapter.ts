import {
  AsenaAdapter,
  assertContextAdapter,
  assertRouteContract,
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
import { ELYSIA_ADAPTER_ID } from './constants';
import type { Context } from './defaults/Context';
import { ElysiaWebsocketAdapter } from './ElysiaWebsocketAdapter';
import {
  createEntryHook,
  createErrorGlue,
  createHandlerGlue,
  createRequestEntry,
  createUnwindHook,
  drain,
  retainBody,
  RouteTable,
} from './pipeline';
import type { ElysiaAdapterOptions } from './types/ElysiaAdapterOptions';
import { contractRouteSchemas, createBodyRules, createContractTranslator, parsePlusJson } from './validation/contract';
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

type ElysiaServer = Server<any>;

type ServeOptionsProvider = () => Promise<AsenaServeOptions> | AsenaServeOptions;

const alreadyStarted = (): Error => new Error('ElysiaAdapter is already started; call stop() before starting it again');

export class ElysiaAdapter extends AsenaAdapter<Context, ValidationSchema> {
  public override readonly name: string = 'ElysiaAdapter';

  private readonly routes: RouteParams<Context, ValidationSchema>[] = [];

  private readonly htmlRoutes: HtmlRoute[] = [];

  private readonly globalMiddlewares: GlobalMiddlewareEntry[] = [];

  protected errorHandler?: ErrorHandler<Context>;

  protected notFoundHandler?: NotFoundHandler<Context>;

  private serveOptionsProvider?: ServeOptionsProvider;

  private _app?: Elysia;

  private starting?: Promise<ElysiaServer>;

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
    const label = `${params.method.toUpperCase()} ${params.path}`;

    assertRouteContract(params, params.contextClass, label);
    assertContextAdapter(params.contextClass, ELYSIA_ADAPTER_ID);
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

  public async start(options?: AsenaStartOptions): Promise<ElysiaServer> {
    if (this.starting !== undefined || (this._app !== undefined && this.stopping === undefined)) {
      throw alreadyStarted();
    }

    const previousStop = this.stopping;

    // A stop() called from here on must wait for this start instead of sharing the earlier stop.
    this.stopping = undefined;

    const starting = previousStop !== undefined ? this.listenAfter(previousStop, options) : this.listen(options);

    this.starting = starting;

    try {
      return await starting;
    } finally {
      if (this.starting === starting) this.starting = undefined;
    }
  }

  public async stop(closeActiveConnections = true): Promise<void> {
    const stopping = (this.stopping ??= this.stopApp(closeActiveConnections));

    try {
      await stopping;
    } finally {
      if (this.stopping === stopping) this.stopping = undefined;
    }
  }

  private async listenAfter(previousStop: Promise<void>, options?: AsenaStartOptions): Promise<ElysiaServer> {
    await previousStop;

    if (this._app !== undefined) throw alreadyStarted();

    return this.listen(options);
  }

  private async stopApp(closeActiveConnections: boolean): Promise<void> {
    await this.starting?.catch(() => undefined);

    const app = this._app;

    if (!app) return;

    await app.stop(closeActiveConnections);
    this._app = undefined;
  }

  private warnUnapplied(): void {
    const unapplied: string[] = [];

    for (const route of this.routes) {
      const label = `${route.method.toUpperCase()} ${route.path}`;

      if (route.validator) unapplied.push(`validator on ${label} (WP-08)`);
      if (route.staticServe) unapplied.push(`static serve on ${label} (WP-09)`);
    }

    if (unapplied.length === 0) return;

    this.logger.warn(
      `ElysiaAdapter: not applied yet, requests run without them: ${unapplied.join('; ')}. ` +
        'Do not rely on this build for guarded or validated routes.',
    );
  }

  private async listen(options?: AsenaStartOptions): Promise<ElysiaServer> {
    this.warnUnapplied();

    const resolved = this.serveOptionsProvider ? await this.serveOptionsProvider() : undefined;
    const app = new Elysia({ handler: { standardHostname: false } });

    const routes = new RouteTable();
    const globals = [...this.globalMiddlewares];

    app.onError(
      createErrorGlue({
        logger: this.logger,
        routes,
        globals,
        errorHandler: this.errorHandler,
        notFoundHandler: this.notFoundHandler,
        translators: [createContractTranslator(routes)],
      }),
    );

    for (const { path, bundle } of this.htmlRoutes) {
      app.get(path, bundle as never);
    }

    app.onParse({ as: 'global' }, retainBody);
    app.derive({ as: 'global' }, createRequestEntry(routes));

    for (const { middleware, config } of globals) {
      app.derive({ as: 'global' }, createEntryHook(middleware, routes, config ?? {}));
    }

    app.onAfterHandle({ as: 'global' }, createUnwindHook());
    app.onAfterResponse({ as: 'global' }, drain);

    for (const route of this.routes) {
      const method = route.method.toUpperCase();
      const path = route.path.startsWith('/') ? route.path : `/${route.path}`;
      const contract = route.contextContract;
      const plugin = new Elysia();

      if (contract) plugin.onParse(parsePlusJson);

      for (const middleware of route.middlewares ?? []) {
        plugin.derive(createEntryHook(middleware, routes));
      }

      if (contract) plugin.derive(createBodyRules(contract));

      routes.add(method, path, { contextClass: route.contextClass, contract });
      app.use(
        plugin.route(
          method,
          path,
          createHandlerGlue(route.handler, routes, contract) as never,
          (contract ? contractRouteSchemas(contract) : {}) as never,
        ),
      );
    }

    const { hostname, port, ...serveOptions } = resolved?.serveOptions ?? {};
    const address = options?.unix ? { unix: options.unix } : { hostname, port: port ?? this.port };

    app.listen({ ...serveOptions, ...address } as Parameters<typeof app.listen>[0]);
    this._app = app;

    return app.server;
  }
}
