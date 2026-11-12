import { AsenaMiddlewareService } from '@asenajs/asena/middleware';
import type { Context } from './Context';

export abstract class MiddlewareService extends AsenaMiddlewareService<Context> {}
