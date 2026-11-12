import type { AdapterDescriptor } from '@asenajs/adapter-conformance';
import { Context, CorsMiddleware, createElysiaAdapter, RateLimiterMiddleware } from '../index';

export const descriptor: AdapterDescriptor = {
  id: 'elysia-adapter',
  packageName: '@asenajs/elysia-adapter',
  createAdapter: ({ logger }) => createElysiaAdapter({ logger }),
  defineContext: (schemas) => Context.define(schemas as never),
  builtins: {
    cors: (options) =>
      class extends CorsMiddleware {
        public constructor() {
          super({ ...options });
        }
      },
    rateLimiter: (options) =>
      class extends RateLimiterMiddleware {
        public constructor() {
          super({ ...options });
        }
      },
  },
  capabilities: {
    'optional.notFoundHook': true,
    'optional.unixSocket': true,
    'optional.routePattern': true,
    'optional.requestIp': true,
    'optional.responseHeaders': true,
    'optional.zodValidator': false,
    'optional.builtinCors': true,
    'optional.builtinRateLimiter': true,
  },
};
