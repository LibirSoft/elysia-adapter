import type { Context } from '../defaults/Context';
import { MiddlewareService } from '../defaults/MiddlewareService';

export interface CorsOptions {
  /** Allowed origins: `'*'` or an exact allow-list. Default `'*'`. */
  origin?: '*' | string[];
  /** Methods announced on a preflight. Default `GET, HEAD, PUT, PATCH, POST, DELETE`. */
  methods?: string[];
  /** Headers announced on a preflight. Default: the preflight's own `Access-Control-Request-Headers`. */
  allowedHeaders?: string[];
  /** `Access-Control-Expose-Headers` on actual requests. Default: not sent. */
  exposedHeaders?: string[];
  /**
   * Sends `Access-Control-Allow-Credentials: true`. With `origin: '*'` the literal `*` is kept, so browsers refuse
   * credentialed requests; list the origins to allow them. Default `false`.
   */
  credentials?: boolean;
  /** `Access-Control-Max-Age` in seconds on a preflight. Default: not sent. */
  maxAge?: number;
}

const DEFAULT_METHODS = ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE'];

export class CorsMiddleware extends MiddlewareService {
  protected readonly options: CorsOptions;

  private readonly methods: string;

  private readonly allowedHeaders: string | undefined;

  private readonly exposedHeaders: string | undefined;

  public constructor(options: CorsOptions = {}) {
    super();
    this.options = options;
    this.methods = (options.methods ?? DEFAULT_METHODS).join(', ');
    this.allowedHeaders = options.allowedHeaders?.join(', ');
    this.exposedHeaders = options.exposedHeaders?.length ? options.exposedHeaders.join(', ') : undefined;
  }

  public async handle(context: Context, next: () => Promise<void>): Promise<Response | void> {
    const origin = context.req.headers.get('origin');

    if (!origin) return next();

    const allowed = this.allowedOrigin(origin);

    if (allowed !== '*') context.appendResponseHeader?.('Vary', 'Origin');

    if (allowed) {
      context.setResponseHeader?.('Access-Control-Allow-Origin', allowed);

      if (this.options.credentials) context.setResponseHeader?.('Access-Control-Allow-Credentials', 'true');
    }

    if (context.req.method === 'OPTIONS' && context.req.headers.has('access-control-request-method')) {
      if (allowed) this.announcePreflight(context);

      return new Response(null, { status: 204 });
    }

    if (allowed && this.exposedHeaders) {
      context.setResponseHeader?.('Access-Control-Expose-Headers', this.exposedHeaders);
    }

    return next();
  }

  private allowedOrigin(origin: string): string | undefined {
    const configured = this.options.origin ?? '*';

    if (configured === '*') return '*';

    return configured.includes(origin) ? origin : undefined;
  }

  private announcePreflight(context: Context): void {
    context.setResponseHeader?.('Access-Control-Allow-Methods', this.methods);

    const headers = this.allowedHeaders ?? context.req.headers.get('access-control-request-headers');

    if (headers) context.setResponseHeader?.('Access-Control-Allow-Headers', headers);

    if (this.options.maxAge !== undefined) {
      context.setResponseHeader?.('Access-Control-Max-Age', String(this.options.maxAge));
    }
  }
}
