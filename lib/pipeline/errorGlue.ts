import type { ServerLogger } from '@asenajs/asena/logger';
import type { Context as ElysiaContext } from 'elysia';
import { driveGlobals, type GlobalMiddleware, unwind } from './bridge';
import type { RouteTable } from './routes';
import { stateOf } from './state';

type ErrorHookContext = ElysiaContext & { code: unknown; error: unknown };

export interface ErrorGlueDeps {
  logger: ServerLogger;
  routes: RouteTable;
  globals: readonly GlobalMiddleware[];
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function answerError(error: unknown, deps: ErrorGlueDeps): Response {
  deps.logger.error('ElysiaAdapter: unhandled error', error);

  return json({ error: 'Internal Server Error' }, 500);
}

async function answerUnmatched(context: ErrorHookContext, deps: ErrorGlueDeps): Promise<Response> {
  try {
    return (await driveGlobals(context, deps.globals, deps.routes)) ?? json({ error: 'Not Found' }, 404);
  } catch (error) {
    return answerError(error, deps);
  }
}

async function handle(context: ErrorHookContext, deps: ErrorGlueDeps): Promise<Response> {
  const state = stateOf(context);
  let response =
    context.code === 'NOT_FOUND' && !state.entered
      ? await answerUnmatched(context, deps)
      : answerError(context.error, deps);
  let final: Response | undefined;

  while (final === undefined) {
    try {
      final = await unwind(context, response);
    } catch (error) {
      response = answerError(error, deps);
    }
  }

  context.set.status = final.status;

  return final;
}

export function createErrorGlue(deps: ErrorGlueDeps) {
  return (context: ErrorHookContext): Promise<Response> => handle(context, deps);
}
