import type { AsenaConfig } from '@asenajs/asena/server/config';
import type { Context } from './Context';

// The interface merge makes the compiler check each optional hook override against AsenaConfig.
/* eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging */
export abstract class ConfigService implements AsenaConfig<Context> {}

/* eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unsafe-declaration-merging */
export interface ConfigService extends AsenaConfig<Context> {}
