import { AsyncLocalStorage } from 'node:async_hooks';
import type { BaseMiddleware } from '@asenajs/asena/adapter';
import type { GlobalMiddlewareRouteConfig } from '@asenajs/asena/server/config';
import { shouldApplyMiddleware } from '@asenajs/asena/utils';
import { type Context as ElysiaContext, status } from 'elysia';
import { carried } from '../errors';
import { isPendingStream, MISPLACED_STREAM_MESSAGE } from '../stream';
import { type RouteTable, wrapperOf } from './routes';
import { peekState, type Runner, stateOf } from './state';

export interface GlobalMiddleware {
  middleware: BaseMiddleware<any>;
  config?: GlobalMiddlewareRouteConfig;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

export const forbidden = (): Response => new Response('Forbidden', { status: 403 });

function shortCircuitResponse(value: unknown, redirected: Response | undefined): Response {
  if (value === false) return forbidden();
  if (isPendingStream(value)) throw new Error(MISPLACED_STREAM_MESSAGE);
  if (value instanceof Response) return value;
  if (redirected) return redirected;

  throw new Error(
    'ElysiaAdapter: a middleware neither called next() nor returned false or a Response, so the request has no answer',
  );
}

export async function enter(
  context: ElysiaContext,
  middleware: BaseMiddleware<any>,
  routes: RouteTable,
): Promise<Response | undefined> {
  const state = stateOf(context);
  const outer: Runner | undefined = state.run;
  const downstream = deferred<undefined>();
  const called = deferred<'next'>();
  let nextCalled = false;

  const next = (): Promise<void> => {
    if (!nextCalled) {
      nextCalled = true;
      state.run = AsyncLocalStorage.snapshot();
      called.resolve('next');
    }

    return downstream.promise;
  };
  const target = middleware.override ? context : wrapperOf(context, routes);
  const invoke = () => middleware.handle(target, next);
  const done = Promise.resolve().then(() => (outer ? outer(invoke) : invoke()));
  const first = await Promise.race([called.promise, done.then((value: unknown) => ({ value }))]);

  if (first === 'next') {
    done.catch(() => undefined);
    state.frames.push({ done, release: () => downstream.resolve(undefined) });

    return undefined;
  }

  return shortCircuitResponse(first.value, state.redirected);
}

export async function unwind(context: ElysiaContext, response: Response): Promise<Response> {
  const state = stateOf(context);

  if (state.early) {
    stage(context, state.early);
    state.early = undefined;
  }

  state.res = response;

  while (state.frames.length > 0) {
    const frame = state.frames.pop();

    frame.release();

    const returned = await frame.done;

    if (isPendingStream(returned)) throw new Error(MISPLACED_STREAM_MESSAGE);
    if (returned instanceof Response) state.res = returned;
  }

  return state.res;
}

export function createEntryHook(
  middleware: BaseMiddleware<any>,
  routes: RouteTable,
  config?: GlobalMiddlewareRouteConfig,
) {
  return (context: ElysiaContext) =>
    carried(async () => {
      if (config && !shouldApplyMiddleware(context.path, config)) return;

      const answer = await enter(context, middleware, routes);

      if (!answer) return;

      const final = await unwind(context, answer);

      return status(final.status as never, final) as never;
    });
}

export function createUnwindHook() {
  return (context: ElysiaContext & { responseValue?: unknown }) => carried(() => unwindAfterHandle(context));
}

async function unwindAfterHandle(context: ElysiaContext & { responseValue?: unknown }): Promise<unknown> {
  const state = peekState(context);

  if (!state || state.frames.length === 0) return undefined;

  const value = context.responseValue;

  if (value instanceof Response) {
    const final = await unwind(context, value);

    return final === value ? undefined : final;
  }

  const set = context.set as { status?: number | string; headers: Record<string, string> };
  const placeholder =
    state.streamed ?? new Response(null, { status: typeof set.status === 'number' ? set.status : 200 });
  const final = await unwind(context, placeholder);

  if (final !== placeholder) return final;

  stage(context, placeholder);

  return undefined;
}

function stage(context: ElysiaContext, response: Response): void {
  const headers = context.set.headers as Record<string, string>;

  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
}

export function drain(context: ElysiaContext): void {
  const state = peekState(context);

  if (!state) return;

  for (const frame of state.frames.splice(0)) frame.release();
}

export async function driveMiddlewares(
  context: ElysiaContext,
  globals: readonly GlobalMiddleware[],
  routes: RouteTable,
): Promise<Response | undefined> {
  for (const { middleware, config } of globals) {
    if (!shouldApplyMiddleware(context.path, config)) continue;

    const answer = await enter(context, middleware, routes);

    if (answer) return answer;
  }

  const matched = routes.find(context.request.method, (context as { route?: string }).route);

  for (const middleware of matched?.middlewares ?? []) {
    const answer = await enter(context, middleware, routes);

    if (answer) return answer;
  }

  return undefined;
}
