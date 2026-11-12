import type { BaseStaticServeParams } from '@asenajs/asena/adapter';
import type { Context as ElysiaContext } from 'elysia';
import type { Context } from '../defaults/Context';
import type { FeatureDeps } from '../pipeline/deps';
import type { StaticServeExtras } from '../types/StaticServeExtras';
import { notImplemented } from '../utils/notImplemented';

export type StaticHandlerGlue = (context: ElysiaContext) => unknown;

export function createStaticHandler(
  _staticServe: BaseStaticServeParams<Context, StaticServeExtras>,
  _deps: FeatureDeps,
): StaticHandlerGlue {
  return notImplemented('createStaticHandler', 'WP-09');
}
