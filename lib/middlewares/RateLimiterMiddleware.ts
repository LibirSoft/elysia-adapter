import type { Context } from '../defaults/Context';
import { MiddlewareService } from '../defaults/MiddlewareService';
import { notImplemented } from '../utils/notImplemented';

export interface RateLimiterOptions {
  capacity?: number;
  refillRate?: number;
  keyGenerator?: (context: Context) => string;
}

export class RateLimiterMiddleware extends MiddlewareService {
  protected readonly options: RateLimiterOptions;

  public constructor(options: RateLimiterOptions = {}) {
    super();
    this.options = options;
  }

  public handle(_context: Context, _next: () => Promise<void>): Promise<void> {
    return notImplemented('RateLimiterMiddleware.handle', 'WP-12');
  }
}
