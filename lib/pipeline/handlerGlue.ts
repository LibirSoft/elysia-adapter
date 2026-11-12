import type { AsenaHandler, RequestSchemas } from '@asenajs/asena/adapter';
import type { Context as ElysiaContext } from 'elysia';
import { carried } from '../errors';
import { takeStream } from '../stream';
import { fillValidatedInput } from '../validation/contract';
import { type RouteTable, wrapperOf } from './routes';
import { stateOf } from './state';

export type StreamFailure = (error: unknown, context: ElysiaContext) => Promise<Response>;

export function createHandlerGlue(
  handler: AsenaHandler<any>,
  routes: RouteTable,
  contract?: Readonly<RequestSchemas>,
  streamFailure?: StreamFailure,
) {
  return (context: ElysiaContext): Promise<unknown> =>
    carried(async () => {
      const state = stateOf(context);
      const wrapper = wrapperOf(context, routes);

      if (contract) fillValidatedInput(context, contract);

      const call = () => handler(wrapper);
      const result = await (state.run ? state.run(call) : call());
      const set = context.set as { status?: number | string; headers: Record<string, string> };
      const placeholder = result as Response;
      const fail = streamFailure
        ? (error: unknown) => {
            placeholder.headers.forEach((value, key) => {
              if (set.headers[key] === value) delete set.headers[key];
            });

            return streamFailure(error, context);
          }
        : undefined;
      const stream = takeStream(result, fail);

      if (!stream) return result ?? state.redirected;

      state.streamed = placeholder;
      set.status = placeholder.status;
      placeholder.headers.forEach((value, key) => {
        set.headers[key] = value;
      });

      return stream;
    });
}
