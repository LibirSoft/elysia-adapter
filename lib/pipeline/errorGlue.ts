import type { ServerLogger } from '@asenajs/asena/logger';

interface ErrorHookContext {
  code: unknown;
  error: unknown;
  set: { status?: number | string };
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function answer(context: ErrorHookContext, logger: ServerLogger): Response {
  const response =
    context.code === 'NOT_FOUND' ? json({ error: 'Not Found' }, 404) : json({ error: 'Internal Server Error' }, 500);

  if (response.status >= 500) {
    logger.error('ElysiaAdapter: unhandled error', context.error);
  }

  context.set.status = response.status;

  return response;
}

export function createErrorGlue(logger: ServerLogger) {
  return (context: ErrorHookContext): Response => answer(context, logger);
}
