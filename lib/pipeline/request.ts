import type { Context as ElysiaContext } from 'elysia';
import { type RouteTable, wrapperOf } from './routes';
import { stateOf } from './state';

export function retainBody(context: ElysiaContext): void {
  const state = stateOf(context);

  if (!context.request.bodyUsed) state.retained ??= context.request.clone();
}

export function createRequestEntry(routes: RouteTable) {
  return (context: ElysiaContext): void => {
    const state = stateOf(context);

    if (state.entered) return;

    state.headers = context.headers;
    state.query = context.query;
    state.params = context.params;
    state.body = context.body;
    state.entered = true;
    wrapperOf(context, routes);
  };
}
