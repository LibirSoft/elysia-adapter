import { ElysiaAdapter } from '../ElysiaAdapter';
import type { ElysiaAdapterOptions } from '../types/ElysiaAdapterOptions';

export const createElysiaAdapter = (options?: ElysiaAdapterOptions): ElysiaAdapter => new ElysiaAdapter(options);
