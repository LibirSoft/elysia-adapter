import { type ErrorHandler, HttpException, isHttpException, type NotFoundHandler } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import { type Context as ElysiaContext, NotFoundError, ParseError } from 'elysia';
import { uncarry } from '../errors';
import { isPendingStream, MISPLACED_STREAM_MESSAGE } from '../stream';
import { driveMiddlewares, type GlobalMiddleware, unwind } from './bridge';
import { type RouteTable, wrapperOf } from './routes';
import { stateOf } from './state';

type ErrorHookContext = ElysiaContext & { code: unknown; error: unknown };

export type ErrorTranslator = (error: unknown, context: ElysiaContext) => unknown;

export interface ErrorGlueDeps {
  logger: ServerLogger;
  routes: RouteTable;
  globals: readonly GlobalMiddleware[];
  errorHandler?: ErrorHandler<any>;
  notFoundHandler?: NotFoundHandler<any>;
  translators?: readonly ErrorTranslator[];
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export const notFoundResponse = (): Response => json({ error: 'Not Found' }, 404);

export function defaultErrorResponse(error: unknown): Response {
  if (isHttpException(error)) {
    return typeof error.getResponse === 'function' ? error.getResponse() : json({ error: error.message }, error.status);
  }

  return json({ error: 'Internal Server Error' }, 500);
}

function translate(error: unknown, context: ElysiaContext, deps: ErrorGlueDeps): unknown {
  const original = uncarry(error);

  if (original instanceof ParseError) return new HttpException(400, 'Bad Request', { cause: original });

  return (deps.translators ?? []).reduce((value, translator) => translator(value, context), original);
}

async function answerError(error: unknown, context: ElysiaContext, deps: ErrorGlueDeps): Promise<Response> {
  let handlerError: unknown;

  if (deps.errorHandler) {
    let answered: unknown;

    try {
      answered = await deps.errorHandler(error as Error, wrapperOf(context, deps.routes));
    } catch (thrown) {
      handlerError = thrown ?? new Error(`the error handler threw ${String(thrown)}`);
    }

    if (isPendingStream(answered)) handlerError = new Error(MISPLACED_STREAM_MESSAGE);
    else if (answered instanceof Response) return answered;
  }

  const response = defaultErrorResponse(error);
  const meta = { status: response.status, error, ...(handlerError !== undefined && { handlerError }) };

  if (response.status >= 500) deps.logger.error('ElysiaAdapter: request failed', meta);
  else deps.logger.warn('ElysiaAdapter: request failed', meta);

  return response;
}

async function answerNotFound(context: ElysiaContext, deps: ErrorGlueDeps): Promise<Response> {
  if (deps.notFoundHandler) {
    try {
      const answered = await deps.notFoundHandler(wrapperOf(context, deps.routes), {
        path: context.path,
        method: context.request.method.toUpperCase(),
      });

      if (answered instanceof Response) return answered;
    } catch (error) {
      deps.logger.error('ElysiaAdapter: the not-found handler threw; answering the default 404', { error });
    }
  }

  return notFoundResponse();
}

async function answer(context: ErrorHookContext, deps: ErrorGlueDeps): Promise<Response> {
  if (!stateOf(context).entered) {
    const shortCircuit = await driveMiddlewares(context, deps.globals, deps.routes);

    if (shortCircuit) return shortCircuit;
  }

  if (uncarry(context.error) instanceof NotFoundError) {
    return answerNotFound(context, deps);
  }

  return answerError(translate(context.error, context, deps), context, deps);
}

async function handle(context: ErrorHookContext, deps: ErrorGlueDeps): Promise<Response> {
  let response: Response;

  try {
    response = await answer(context, deps);
  } catch (thrown) {
    response = await answerError(translate(thrown, context, deps), context, deps);
  }

  let final: Response | undefined;

  while (final === undefined) {
    try {
      final = await unwind(context, response);
    } catch (thrown) {
      response = await answerError(translate(thrown, context, deps), context, deps);
    }
  }

  context.set.status = final.status;

  return final;
}

export function answerStreamFailure(error: unknown, context: ElysiaContext, deps: ErrorGlueDeps): Promise<Response> {
  return answerError(translate(error, context, deps), context, deps).catch(() =>
    json({ error: 'Internal Server Error' }, 500),
  );
}

export function createErrorGlue(deps: ErrorGlueDeps) {
  return (context: ErrorHookContext): Promise<Response> => handle(context, deps).catch(() => fallback(context));
}

function fallback(context: ErrorHookContext): Response {
  context.set.status = 500;

  return json({ error: 'Internal Server Error' }, 500);
}
