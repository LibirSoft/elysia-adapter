import type { AsenaContext } from '@asenajs/asena/adapter';
import { defineContext } from '../defineContext';

export type Context<R extends Response = Response> = AsenaContext<Request, R>;

export const Context = { define: defineContext };
