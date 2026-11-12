# @asenajs/elysia-adapter

> **For testing purposes only. Not fit for use.**
>
> This adapter exists to test the AsenaJS adapter conformance suite. It is not production-ready, it is not published
> to npm, and it comes with no support and no stability guarantee. It has known open bugs, it has never been fully
> reviewed, and on some paths it is several times slower than the first-party adapters. See
> [docs/known-issues.md](docs/known-issues.md) and [TASKS.md](TASKS.md).
>
> For real applications use a first-party adapter:
> [`@asenajs/ergenecore`](https://www.npmjs.com/package/@asenajs/ergenecore) or
> [`@asenajs/hono-adapter`](https://www.npmjs.com/package/@asenajs/hono-adapter).

An [AsenaJS](https://asena.sh) HTTP and WebSocket adapter built on [Elysia](https://elysiajs.com) 1.4.x.

It was written as an experiment: an independent adapter, built the way a third party would build one, to measure how
well `@asenajs/adapter-conformance` describes the Asena adapter contract. The adapter is the instrument; the result is
[docs/suite-evaluation.md](docs/suite-evaluation.md).

## Requirements

- Bun `>= 1.4.0`
- Peer dependencies: `@asenajs/asena` `^0.13.0`, `elysia` `^1.4.32`, `typescript` `^5.9.3`
- A logger. `AsenaServerFactory.create` needs an object with the `ServerLogger` shape from `@asenajs/asena/logger`
  (`info`, `warn`, `error`, `profile`, optionally `debug`). `console` has that shape. The adapter's own `logger`
  option is optional and falls back to `console`. `@asenajs/asena-logger` is not a peer of this package.
- Decorator support in the application's `tsconfig.json`:

```json
{ "compilerOptions": { "experimentalDecorators": true, "emitDecoratorMetadata": true } }
```

## Installing

The package is not on npm. Build a tarball from a checkout:

```bash
git clone https://github.com/LibirSoft/elysia-adapter.git
cd elysia-adapter
bun install
bun run build
bun pm pack   # writes asenajs-elysia-adapter-0.1.0.tgz
```

Then add it to the application together with its peers:

```bash
bun add @asenajs/asena elysia ../elysia-adapter/asenajs-elysia-adapter-0.1.0.tgz
```

Installing straight from the git URL is not supported: `dist/` is not committed and nothing builds it on install.

## Minimal application

```typescript
import { AsenaServerFactory } from '@asenajs/asena';
import { Controller } from '@asenajs/asena/decorators';
import { Get } from '@asenajs/asena/decorators/http';
import { createElysiaAdapter, type Context } from '@asenajs/elysia-adapter';

@Controller('/')
class HelloController {
  @Get('/')
  public async hello(context: Context) {
    return context.send('Hello World!');
  }
}

const logger = console;
const adapter = createElysiaAdapter({ logger });
const server = await AsenaServerFactory.create({ adapter, logger, port: 3000, components: [HelloController] });

await server.start();
```

## Exports

| Export | Purpose |
| --- | --- |
| `createElysiaAdapter(options?)` | Creates an `ElysiaAdapter`. Options: `logger?: ServerLogger` (default `console`) and `websocketAdapter?: ElysiaWebsocketAdapter` (default: a new one on the same logger). |
| `ElysiaAdapter` | The adapter class. `adapter.app` is the underlying `Elysia` instance while the server runs, `undefined` otherwise. |
| `Context` | The handler context type, `AsenaContext<Request, Response>`. `Context.define(schemas)` builds a route context class (see Validation). |
| `ConfigService`, `MiddlewareService`, `ValidationService`, `StaticServeService` | Abstract bases for `@Config`, `@Middleware`, `@Middleware({ validator: true })` and `@StaticServe` components, typed for this adapter's `Context`. |
| `ElysiaWebsocketAdapter` | The WebSocket adapter; takes a logger. Created for you unless passed as `websocketAdapter`. |
| `CorsMiddleware`, `RateLimiterMiddleware` | Built-in middlewares, with `CorsOptions` and `RateLimiterOptions`. |
| `ElysiaContextWrapper`, `defineContext`, `ELYSIA_ADAPTER_ID` | The context implementation, the function behind `Context.define`, and the adapter id `'elysia-adapter'`. |

### Validation

The legacy `validator:` dialect is TypeBox, through Elysia's `t`. It is not zod. A validator may implement `json()`,
`form()`, `query()`, `param()` and `header()`; a route takes `json` or `form`, not both, and neither on `GET` / `HEAD`.

```typescript
import { Controller, Middleware } from '@asenajs/asena/decorators';
import { Post } from '@asenajs/asena/decorators/http';
import { t } from 'elysia';
import { type Context, ValidationService } from '@asenajs/elysia-adapter';

@Middleware({ validator: true })
class CreateUserValidator extends ValidationService {
  public json() {
    return t.Object({ name: t.String({ minLength: 1 }) });
  }
}

@Controller('/users')
class UserController {
  @Post({ path: '/', validator: CreateUserValidator })
  public async create(context: Context) {
    const body = await context.getBody<{ name: string }>();

    return context.send({ name: body.name }, 201);
  }
}
```

A failure answers `400` with `{ "error": "Validation failed", "target": "json", "issues": [...] }`.

Route context contracts use `Context.define({ body, form, query, params, headers })`. A schema there is either a
TypeBox schema (Elysia's `t`) or any Standard Schema v1 object (`~standard`, for example zod); the two can be mixed
in one contract. The schemas go to Elysia as the route's own schemas, so a TypeBox schema is compiled and run by
Elysia, with its coercion and defaults. The handler declares the class as its parameter type and reads the validated
values from `context.input`:

```typescript
class RenameContext extends Context.define({
  params: t.Object({ id: t.Numeric() }),
  body: t.Object({ name: t.String({ minLength: 3 }) }),
}) {}

@Controller('/users')
class RenameController {
  @Post('/:id/rename')
  public rename(context: RenameContext) {
    const { params, body } = context.input; // { id: number }, { name: string }

    return context.send({ id: params.id, name: body.name });
  }
}
```

A failure answers `400` with `{ "error": "Validation failed", "target": "body", "issues": [...] }`.

### Static files

```typescript
import { join } from 'node:path';
import { Controller, StaticServe } from '@asenajs/asena/decorators';
import { Get } from '@asenajs/asena/decorators/http';
import { StaticServeService } from '@asenajs/elysia-adapter';

@StaticServe({ root: join(import.meta.dir, 'public') })
class PublicFiles extends StaticServeService {
  public rewriteRequestPath(path: string) {
    return path.replace(/^\/static/, '');
  }
}

@Controller('/static')
class StaticController {
  @Get({ path: '/*', staticServe: PublicFiles })
  public serve() {}
}
```

`onFound(path, context)` and `onNotFound(path, context)` are optional hooks. A missing file answers `404` with
`{ "error": "Not Found" }`.

### WebSocket

```typescript
import { WebSocket } from '@asenajs/asena/decorators';
import { AsenaWebSocketService, type Socket } from '@asenajs/asena/web-socket';

@WebSocket('/chat')
class ChatSocket extends AsenaWebSocketService<void> {
  public override onMessage(ws: Socket, message: string | Buffer) {
    ws.send(`echo: ${message}`);
  }
}
```

Elysia parses text frames before any handler runs, and the adapter turns the parsed value back into a string. Text
that reads as JSON or as a number therefore reaches `onMessage` normalised: `{"a": 1}` arrives as `{"a":1}`,
`05321234567` as `5321234567`, `1.50` as `1.5`. Binary frames arrive unchanged.

### CORS and rate limiter

```typescript
import { Config, Middleware } from '@asenajs/asena/decorators';
import { ConfigService, CorsMiddleware, RateLimiterMiddleware } from '@asenajs/elysia-adapter';

@Middleware()
class AppCors extends CorsMiddleware {
  public constructor() {
    super({ origin: ['https://app.example'], credentials: true, maxAge: 600 });
  }
}

@Middleware()
class AppRateLimiter extends RateLimiterMiddleware {
  public constructor() {
    super({ capacity: 100, refillRate: 10 });
  }
}

@Config()
class AppConfig extends ConfigService {
  public globalMiddlewares() {
    return [AppCors, AppRateLimiter];
  }
}
```

- `CorsOptions`: `origin` (`'*'` or a list of exact origins, default `'*'`), `methods`, `allowedHeaders`,
  `exposedHeaders`, `credentials`, `maxAge`.
- `RateLimiterOptions`: `capacity` (default `100`), `refillRate` in tokens per second (default `10`), `keyGenerator`
  (default: the client IP). It is a token bucket held in the memory of one process; a refused request answers `429`.

Both can also be listed in the `middlewares` of a controller or a route. Register every component class
(validators, middlewares, static serve and WebSocket services, the config) in `components`, as with any Asena
application.

## Behaviour that differs from the first-party adapters

The adapter fails 9 conformance scenarios, from six root causes in Elysia's own machinery. An application that
relies on the behaviour the suite expects will see:

- **`%2F` stays encoded in a path parameter.** `GET /items/a%2Fb` gives `getParam('id') === 'a%2Fb'`, not `a/b`
  (`P1.routing.012`).
- **A repeated query key keeps only its last value.** For `?color=red&color=blue`, `getQuery('color')` is `'blue'`,
  `getQueryAll('color')` is `['blue']` and `getAllQueries()` holds `color: 'blue'` (`P1.context.011`, `.012`).
- **Validation runs headers → params → query → body.** Asena documents body / form → query → params → headers, so a
  request that fails more than one target reports a different one (`P1.validation.025`, `.031`).
- **A WebSocket ping payload does not reach the handler.** `onPing` and `onPong` receive an empty `Buffer`
  (`P1.websocket.032`).
- **A whitespace-only JSON body is a parse error.** The request answers `400 Bad Request` before the handler runs;
  the suite expects `getBody()` to resolve `{}` (`P1.context.008`).
- **An HTML `@Page` bundle is served only on its exact path.** The trailing-slash spelling answers `200` with `{}`
  as JSON instead of the page (`P1.static.021`, `.022`).

Each one is recorded with its reason in `test/ledger/` and explained in
[docs/suite-evaluation.md](docs/suite-evaluation.md). Other open bugs and limitations are in
[docs/known-issues.md](docs/known-issues.md).

## Tests

- `bun run test` runs the unit tests and the ledger gate. The gate runs the conformance suite and compares every
  scenario with the outcome recorded in `test/ledger/`: pass, skipped by a capability flag, or an explained red. It
  is green.
- A bare `bun test` also runs `test/conformance.test.ts` directly and is red by design: the suite has no
  expected-failure mechanism, so the 9 explained reds fail there.

Conformance at this commit: 256 scenarios, 232 pass, 15 skipped (the `optional.zodValidator` capability flag is off,
because the legacy validator dialect is TypeBox), 9 explained red.

## Status

- [docs/known-issues.md](docs/known-issues.md): open bugs and limitations
- [TASKS.md](TASKS.md): open work
- [docs/suite-evaluation.md](docs/suite-evaluation.md): the result of the experiment

## License

MIT
