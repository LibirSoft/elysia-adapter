import type { ServerLogger } from '@asenajs/asena/logger';

interface ErrorHookContext {
  code: unknown;
  error: unknown;
  set: { status?: number | string };
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export function createErrorGlue(logger: ServerLogger) {
  return ({ code, error, set }: ErrorHookContext): Response => {
    const response =
      code === 'NOT_FOUND' ? json({ error: 'Not Found' }, 404) : json({ error: 'Internal Server Error' }, 500);

    if (response.status >= 500) {
      logger.error('ElysiaAdapter: unhandled error', error);
    }

    set.status = response.status;

    return response;
  };
}
