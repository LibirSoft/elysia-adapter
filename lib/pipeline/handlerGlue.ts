import type { AsenaHandler, RequestSchemas } from '@asenajs/asena/adapter';
import type { Context as ElysiaContext } from 'elysia';
import { carried } from '../errors';
import { fillValidatedInput } from '../validation/contract';
import { type RouteTable, wrapperOf } from './routes';
import { stateOf } from './state';

export function createHandlerGlue(handler: AsenaHandler<any>, routes: RouteTable, contract?: Readonly<RequestSchemas>) {
  return (context: ElysiaContext): Promise<unknown> =>
    carried(async () => {
      const state = stateOf(context);
      const wrapper = wrapperOf(context, routes);

      if (contract) fillValidatedInput(context, contract);

      const call = () => handler(wrapper);
      const result = await (state.run ? state.run(call) : call());

      return result ?? state.redirected;
    });
}
