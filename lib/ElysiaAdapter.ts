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
  answerStreamFailure,
  createEntryHook,
  createErrorGlue,
  createHandlerGlue,
  createRequestEntry,
  createUnwindHook,
  drain,
  type ErrorGlueDeps,
  type ErrorTranslator,
  type FeatureDeps,
  retainBody,
  RouteTable,
  type StreamFailure,
  wrapperOf,
} from './pipeline';
import { createStaticHandler } from './static';
import type { ElysiaAdapterOptions } from './types/ElysiaAdapterOptions';
import type { ValidationSchema } from './types/ValidationSchema';
import {
  assertBodyContractMethod,
  contractRouteSchemas,
  createBodyRules,
  createContractTranslator,
  parsePlusJson,
  prepareLegacyValidator,
} from './validation';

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

  private readonly websocketRoutes: WebsocketRouteParams<Context>[] = [];

  private readonly wsAdapter: ElysiaWebsocketAdapter;

  protected errorHandler?: ErrorHandler<Context>;

  protected notFoundHandler?: NotFoundHandler<Context>;

  private serveOptionsProvider?: ServeOptionsProvider;

  private _app?: Elysia;

  private starting?: Promise<ElysiaServer>;

  private stopping?: Promise<void>;

  public constructor(options: ElysiaAdapterOptions = {}) {
    const logger: ServerLogger = options.logger ?? console;
    const websocketAdapter = options.websocketAdapter ?? new ElysiaWebsocketAdapter(logger);

    super(logger, websocketAdapter);
    this.wsAdapter = websocketAdapter;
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
    assertBodyContractMethod(params.contextContract, params.method.toUpperCase(), label);
    assertContextAdapter(params.contextClass, ELYSIA_ADAPTER_ID);
    this.routes.push(params);
  }

  public registerHTMLRoute(path: string, htmlBundle: unknown, _controllerName?: string, _basePath?: string): void {
    this.htmlRoutes.push({ path, bundle: htmlBundle });
  }

  public registerWebsocketRoute(params: WebsocketRouteParams<Context>): void {
    this.websocketRoutes.push(params);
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
    await this.wsAdapter.shutdown();

    const app = this._app;

    if (!app) return;

    await app.stop(closeActiveConnections);
    this._app = undefined;
  }

  private assertNoHtmlCollision(): void {
    const taken = new Map<string, string>();

    for (const route of this.routes) taken.set(normalizePath(route.path), `${route.method.toUpperCase()} route`);
    for (const route of this.websocketRoutes) taken.set(normalizePath(route.path), 'WebSocket route');

    for (const { path } of this.htmlRoutes) {
      const owner = taken.get(normalizePath(path));

      if (owner) {
        throw new Error(`ElysiaAdapter: HTML route collision: ${path} is also served by a ${owner}`);
      }
    }
  }

  private async listen(options?: AsenaStartOptions): Promise<ElysiaServer> {
    this.assertNoHtmlCollision();

    const resolved = this.serveOptionsProvider ? await this.serveOptionsProvider() : undefined;
    const app = new Elysia({ handler: { standardHostname: false } });
    const routes = new RouteTable();
    const globals = [...this.globalMiddlewares];
    const translators: ErrorTranslator[] = [createContractTranslator(routes)];
    const deps: FeatureDeps = {
      logger: this.logger,
      wrapperOf: (context) => wrapperOf(context, routes),
      entryHooks: (middlewares) => middlewares.map((middleware) => createEntryHook(middleware, routes)),
    };

    const errorDeps: ErrorGlueDeps = {
      logger: this.logger,
      routes,
      globals,
      errorHandler: this.errorHandler,
      notFoundHandler: this.notFoundHandler,
      translators,
    };
    const streamFailure: StreamFailure = (error, context) => answerStreamFailure(error, context, errorDeps);

    app.onError(createErrorGlue(errorDeps));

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
      await this.mountRoute(app, route, routes, deps, translators, streamFailure);
    }

    const websockets = this.websocketRoutes.length > 0;

    if (websockets) {
      await this.wsAdapter.prepareWebSocket(resolved?.wsOptions);
      this.wsAdapter.mount(app, this.websocketRoutes, deps);
    }

    const { hostname, port: _ignoredPort, ...serveOptions } = resolved?.serveOptions ?? {};
    const address = options?.unix ? { unix: options.unix } : { hostname, port: this.port };

    app.listen({
      ...serveOptions,
      ...address,
      ...(websockets && { websocket: this.wsAdapter.listenOptions() }),
    } as Parameters<typeof app.listen>[0]);
    this._app = app;

    if (websockets) await this.wsAdapter.startWebsocket(app.server);

    return app.server;
  }

  private async mountRoute(
    app: Elysia,
    route: RouteParams<Context, ValidationSchema>,
    routes: RouteTable,
    deps: FeatureDeps,
    translators: ErrorTranslator[],
    streamFailure: StreamFailure,
  ): Promise<void> {
    const method = route.method.toUpperCase();
    const path = normalizeLeadingSlash(route.path);
    const contract = route.contextContract;
    const legacy = route.validator
      ? await prepareLegacyValidator(route.validator, {
          cache: route.validatorCache !== false,
          routeLabel: `${method} ${path}`,
          logger: this.logger,
        })
      : undefined;
    const plugin = new Elysia();
    const entry = { contextClass: route.contextClass, contract, middlewares: route.middlewares ?? [] };

    if (contract) plugin.onParse(parsePlusJson);

    for (const hook of deps.entryHooks(route.middlewares ?? [])) plugin.derive(hook as never);

    if (contract) plugin.derive(createBodyRules(contract));
    if (legacy?.perRequest) plugin.derive(legacy.perRequest as never);

    if (legacy) {
      translators.push((error, context) =>
        routes.find(context.request.method, (context as { route?: string }).route) === entry
          ? legacy.translate(error, context)
          : error,
      );
    }

    const glue = createHandlerGlue(route.handler, routes, contract, streamFailure);
    const handler = route.staticServe ? createStaticHandler(route.staticServe, deps, glue) : glue;
    const schemas = contract ? contractRouteSchemas(contract) : (legacy?.schemas ?? {});

    routes.add(method, path, entry);
    app.use(plugin.route(method, path, handler as never, schemas as never));
  }
}

function normalizeLeadingSlash(path: string): string {
  return path.startsWith('/') ? path : `/${path}`;
}

function normalizePath(path: string): string {
  const leading = normalizeLeadingSlash(path);

  return leading.length > 1 && leading.endsWith('/') ? leading.slice(0, -1) : leading;
}
