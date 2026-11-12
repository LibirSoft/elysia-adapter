import type { Context } from '../defaults/Context';
import { MiddlewareService } from '../defaults/MiddlewareService';
import { notImplemented } from '../utils/notImplemented';

export interface CorsOptions {
  origin?: '*' | string[];
  methods?: string[];
  allowedHeaders?: string[];
  exposedHeaders?: string[];
  credentials?: boolean;
  maxAge?: number;
}

export class CorsMiddleware extends MiddlewareService {
  protected readonly options: CorsOptions;

  public constructor(options: CorsOptions = {}) {
    super();
    this.options = options;
  }

  public handle(_context: Context, _next: () => Promise<void>): Promise<void> {
    return notImplemented('CorsMiddleware.handle', 'WP-12');
  }
}
