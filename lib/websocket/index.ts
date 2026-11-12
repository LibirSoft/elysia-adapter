import type { WebsocketRouteParams } from '@asenajs/asena/adapter';
import type { Context } from '../defaults/Context';
import type { FeatureDeps } from '../pipeline/deps';

export * from './frames';
export * from './options';

export type WebsocketRoute = WebsocketRouteParams<Context>;

export type WebsocketDeps = FeatureDeps;
