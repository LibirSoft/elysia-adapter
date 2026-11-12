import { describe, expect, it } from 'bun:test';
import { type AsenaContext, type AsenaNextHandler, HttpException, isValidationError } from '@asenajs/asena/adapter';
import { Config, Controller, ExceptionHandler, Middleware } from '@asenajs/asena/decorators';
import { Get, Post } from '@asenajs/asena/decorators/http';
import { Catch, type ExceptionContext } from '@asenajs/asena/exception';
import { AsenaMiddlewareService } from '@asenajs/asena/middleware';
import type { AsenaConfig } from '@asenajs/asena/server/config';
import { createTestApp, createWebTest, silentLogger } from '@asenajs/asena/test';
import { t } from 'elysia';
import { ValidationService } from '../../../lib/defaults';
import { createElysiaAdapter } from '../../../lib/utils/createElysiaAdapter';

type Ctx = AsenaContext<any, any>;
type Component = new (...args: any[]) => unknown;

const JSON_HEADERS = { 'content-type': 'application/json' };
const UUID = '3f2b8c4e-6a1d-4f7e-9b2a-5c8d1e0f4a6b';

const json = (body: unknown): RequestInit => ({ headers: JSON_HEADERS, body: JSON.stringify(body) });

const boot = (components: Component[]) =>
  createTestApp({
    adapter: createElysiaAdapter({ logger: silentLogger }),
    components,
    logger: silentLogger,
    dispatch: 'socket',
  });

describe('the legacy TypeBox validator in a booted application', () => {
  it('runs a route middleware and rejects a bad body with 400', async () => {
    @Middleware()
    class MarkMiddleware extends AsenaMiddlewareService {
      public async handle(context: Ctx, next: AsenaNextHandler) {
        context.setValue('mark', 'ran');
        await next();
      }
    }

    @Middleware({ validator: true })
    class EchoValidator extends ValidationService {
      public json() {
        return t.Object({ name: t.String({ minLength: 1 }) });
      }
    }

    @Controller('/smoke')
    class EchoController {
      @Post({ path: '/echo', middlewares: [MarkMiddleware], validator: EchoValidator })
      public async echo(context: Ctx) {
        const body = await context.getBody<{ name: string }>();

        return context.send({ name: body.name, middleware: context.getValue('mark') });
      }
    }

    await using app = await boot([EchoController, EchoValidator, MarkMiddleware]);

    await app
      .post('/smoke/echo', json({ name: 'asena' }))
      .expectStatus(200)
      .expectJson({ name: 'asena', middleware: 'ran' });
    await app.post('/smoke/echo', json({ name: 42 })).expectStatus(400);
  });

  it('keeps the validator of a route inherited from an undecorated base class', async () => {
    const calls = { handler: 0, factory: 0 };

    @Middleware({ validator: true })
    class InheritedValidator extends ValidationService {
      public json() {
        calls.factory++;

        return t.Object({ name: t.String({ minLength: 1 }) });
      }
    }

    class BaseController {
      @Post({ path: '/inherited', validator: InheritedValidator })
      public async inherited(context: Ctx) {
        calls.handler++;

        return context.send(await context.getBody());
      }
    }

    @Controller('/child')
    class ChildController extends BaseController {}

    await using app = await boot([ChildController, InheritedValidator]);

    await app.post('/child/inherited', json({ name: '' })).expectStatus(400);
    expect(calls.handler).toBe(0);
    await app
      .post('/child/inherited', json({ name: 'ada' }))
      .expectStatus(200)
      .expectJson({ name: 'ada' });
    expect(calls.factory).toBeGreaterThanOrEqual(1);
  });

  it('a failure reaches @Catch(HttpException), not @Catch(Error)', async () => {
    const calls: string[] = [];

    @Middleware({ validator: true })
    class CreateValidator extends ValidationService {
      public json() {
        return t.Object({ name: t.String({ minLength: 1 }) });
      }
    }

    @Controller('/exceptions')
    class CreateController {
      @Post({ path: '/create', validator: CreateValidator })
      public create(context: Ctx) {
        calls.push('handler');

        return context.send({ created: true });
      }
    }

    @ExceptionHandler()
    class Handler {
      @Catch(HttpException)
      public http(error: HttpException, ctx: ExceptionContext<Ctx>) {
        calls.push('http');

        if (ctx.scope !== 'http') return undefined;

        const target = isValidationError(error) ? error.target : undefined;

        return ctx.context.send({ by: 'http', status: error.status, target }, 520);
      }

      @Catch(Error)
      public error(error: Error, ctx: ExceptionContext<Ctx>) {
        calls.push('error');

        if (ctx.scope !== 'http') return undefined;

        return ctx.context.send({ by: 'error', name: error.name }, 520);
      }
    }

    await using app = await boot([CreateController, CreateValidator, Handler]);

    await app
      .post('/exceptions/create', json({ name: '' }))
      .expectStatus(520)
      .expectJson({ by: 'http', status: 400, target: 'json' });
    expect(calls).toEqual(['http']);
  });

  it('a @Config onError receives the validation error and answers', async () => {
    const errors: Error[] = [];

    @Middleware({ validator: true })
    class QueryValidator extends ValidationService {
      public query() {
        return t.Object({ page: t.Numeric() });
      }
    }

    @Controller('/config')
    class ListController {
      @Get({ path: '/list', validator: QueryValidator })
      public async list(context: Ctx) {
        return context.send({ page: await context.getQuery('page') });
      }
    }

    @Config()
    class OnErrorConfig implements AsenaConfig {
      public onError(error: Error, context: Ctx) {
        errors.push(error);

        return context.send({ captured: true }, 499);
      }
    }

    await using app = await boot([ListController, QueryValidator, OnErrorConfig]);

    await app.get('/config/list?page=abc').expectStatus(499).expectJson({ captured: true });
    expect(errors.map((error) => [isValidationError(error), (error as { target?: string }).target])).toEqual([
      [true, 'query'],
    ]);
    await app.get('/config/list?page=2').expectStatus(200).expectJson({ page: '2' });
  });

  it('runs global -> controller -> route middlewares, then the validator, then the handler', async () => {
    const order: string[] = [];
    const recorder = (name: string) => {
      @Middleware({ name: `Order${name}` })
      class Recorder extends AsenaMiddlewareService {
        public async handle(_context: Ctx, next: AsenaNextHandler) {
          order.push(name);
          await next();
        }
      }

      return Recorder;
    };
    const GlobalMiddleware = recorder('global');
    const ControllerMiddleware = recorder('controller');
    const RouteMiddleware = recorder('route');

    @Middleware({ validator: true })
    class OrderValidator extends ValidationService {
      public json() {
        return t.Object({ name: t.String({ minLength: 1 }) });
      }
    }

    @Controller({ path: '/order', middlewares: [ControllerMiddleware] })
    class OrderController {
      @Post({ path: '/run', middlewares: [RouteMiddleware], validator: OrderValidator })
      public run(context: Ctx) {
        order.push('handler');

        return context.send({ ok: true });
      }
    }

    @Config()
    class OrderConfig implements AsenaConfig {
      public globalMiddlewares() {
        return [GlobalMiddleware];
      }
    }

    await using app = await boot([
      OrderController,
      OrderValidator,
      OrderConfig,
      GlobalMiddleware,
      ControllerMiddleware,
      RouteMiddleware,
    ]);

    await app.post('/order/run', json({ name: 'ada' })).expectStatus(200);
    expect(order).toEqual(['global', 'controller', 'route', 'handler']);

    order.length = 0;

    await app.post('/order/run', json({ name: '' })).expectStatus(400);
    expect(order).toEqual(['global', 'controller', 'route']);
  });

  it('createWebTest registers the route validators for real', async () => {
    @Middleware({ name: 'WebParamValidator', validator: true })
    class WebParamValidator extends ValidationService {
      public param() {
        return t.Object({ id: t.String({ format: 'uuid' }) });
      }
    }

    @Middleware({ name: 'WebQueryValidator', validator: true })
    class WebQueryValidator extends ValidationService {
      public query() {
        return t.Object({ limit: t.Optional(t.Numeric()) });
      }
    }

    @Controller('/web')
    class WebController {
      @Get({ path: '/', validator: WebQueryValidator })
      public list(context: Ctx) {
        return context.send([]);
      }

      @Get({ path: '/:id', validator: WebParamValidator })
      public byId(context: Ctx) {
        return context.send({ id: context.getParam('id') });
      }
    }

    const { app } = await createWebTest({
      adapter: createElysiaAdapter({ logger: silentLogger }),
      controllers: [WebController],
      logger: silentLogger,
      dispatch: 'socket',
    });

    await using _app = app;

    expect(app.container.has('WebParamValidator')).toBe(true);
    expect(app.container.has('WebQueryValidator')).toBe(true);
    await app.get(`/web/${UUID}`).expectStatus(200).expectJson({ id: UUID });
    await app.get('/web/not-a-uuid').expectStatus(400);
    await app.get('/web?limit=x').expectStatus(400);
    await app.get('/web?limit=3').expectStatus(200);
  });
});
