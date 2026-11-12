import type { BaseMiddleware } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import type { Context as ElysiaContext } from 'elysia';
import type { ElysiaContextWrapper } from '../ElysiaContextWrapper';

export type ElysiaHook = (context: ElysiaContext) => unknown;

export interface FeatureDeps {
  readonly logger: ServerLogger;
  wrapperOf(context: ElysiaContext): ElysiaContextWrapper<any>;
  entryHooks(middlewares: readonly BaseMiddleware<any>[]): ElysiaHook[];
}
