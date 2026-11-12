import type { AsenaHandler } from '@asenajs/asena/adapter';
import type { Context as ElysiaContext } from 'elysia';
import { type RouteTable, wrapperOf } from './routes';
import { stateOf } from './state';

export function createHandlerGlue(handler: AsenaHandler<any>, routes: RouteTable) {
  return async (context: ElysiaContext): Promise<unknown> => {
    const state = stateOf(context);
    const wrapper = wrapperOf(context, routes);
    const call = () => handler(wrapper);
    const result = await (state.run ? state.run(call) : call());

    return result ?? state.redirected;
  };
}
