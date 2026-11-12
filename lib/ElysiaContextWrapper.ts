import type {
  AsenaContext,
  AsenaSSEStreamWriter,
  AsenaStreamWriter,
  CookieExtra,
  InputMap,
  InputTarget,
  SendOptions,
} from '@asenajs/asena/adapter';
import type { Context as ElysiaContext } from 'elysia';
import { parseCookie } from 'elysia/cookies';
import { signCookie, unsignCookie } from 'elysia/utils';
import { stateOf, type RequestState } from './pipeline/state';
import { createStream, type StreamCallback, type StreamErrorCallback } from './stream';

type Jar = Record<string, { value: unknown; set(options: Record<string, unknown>): unknown }>;

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

function secretOf(secret: string | BufferSource): string {
  if (typeof secret === 'string') return secret;

  try {
    return strictUtf8.decode(secret);
  } catch {
    throw new TypeError(
      "ElysiaAdapter: a BufferSource cookie secret that is not valid UTF-8 is refused - Elysia signs with the secret's text, so the invalid bytes would be replaced and distinct secrets could collide",
    );
  }
}

function headerMap(request: Request): Record<string, string> {
  const headers: Record<string, string> = {};

  request.headers.forEach((value, key) => {
    headers[key] = value;
  });

  return headers;
}

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);

  return JSON.stringify(value) ?? '';
}

const textOrUndefined = (value: unknown): string | undefined =>
  value === undefined || value === null ? undefined : text(value);

export class ElysiaContextWrapper<I extends InputMap = Record<never, never>> implements AsenaContext<
  Request,
  Response
> {
  private readonly _context: ElysiaContext;

  private readonly _state: RequestState;

  public constructor(context: ElysiaContext) {
    this._context = context;
    this._state = stateOf(context);
    this._state.wrapper ??= this;
  }

  public get context(): ElysiaContext {
    return this._context;
  }

  public get req(): Request {
    return this._context.request;
  }

  public get res(): Response {
    return this._state.res ?? (this._state.early ??= new Response(null));
  }

  public set res(response: Response) {
    this._state.res = response;
  }

  public get routePattern(): string | undefined {
    return (this._context as { route?: string }).route || undefined;
  }

  public get input(): Readonly<I> {
    return this._state.input.input as Readonly<I>;
  }

  public setValidated(target: InputTarget, value: unknown): void {
    this._state.input.set(target, value);
  }

  public completeValidatedInput(): void {
    this._state.input.complete();
  }

  public get headers(): Record<string, string> {
    return (this._state.headers ??= this._context.headers ?? headerMap(this.req));
  }

  public getParam(name: string): string {
    return (this._state.params ?? this._context.params)?.[name];
  }

  public async getBody<U>(): Promise<U> {
    if (this._state.input.has('body')) return this._state.input.get('body') as U;

    return (this.parsedBody() ?? {}) as U;
  }

  public async getParseBody(): Promise<any> {
    if (this._state.input.has('form')) return this._state.input.get('form');

    return this.parsedBody() ?? {};
  }

  public async getArrayBuffer(): Promise<ArrayBuffer> {
    return this.rawRequest().arrayBuffer();
  }

  public async getBlob(): Promise<Blob> {
    const request = this.rawRequest();

    return new Blob([await request.arrayBuffer()], { type: request.headers.get('content-type') ?? '' });
  }

  public async getFormData(): Promise<FormData> {
    return this.rawRequest().formData();
  }

  public async getQuery(name: string): Promise<string | undefined> {
    const value = this.queries()[name];

    return textOrUndefined(Array.isArray(value) ? value[value.length - 1] : value);
  }

  public async getQueryAll(name: string): Promise<string[]> {
    const value = this.queries()[name];

    if (value === undefined || value === null) return [];

    return Array.isArray(value) ? value.map(text) : [text(value)];
  }

  public getAllQueries(): Record<string, string | string[]> {
    const all: Record<string, string | string[]> = {};

    for (const [key, value] of Object.entries(this.queries())) {
      if (value !== undefined && value !== null) all[key] = Array.isArray(value) ? value.map(text) : text(value);
    }

    return all;
  }

  public async getCookie(name: string, secret?: string | BufferSource): Promise<string | false> {
    const value = textOrUndefined((await this.jar())[name]?.value);

    if (value === undefined) return false;
    if (secret === undefined) return value;

    return unsignCookie(value, secretOf(secret));
  }

  public async setCookie(name: string, value: string, options?: CookieExtra<Record<string, unknown>>): Promise<void> {
    const stored = options?.secret !== undefined ? await signCookie(value, secretOf(options.secret)) : value;

    (await this.jar())[name].set({ ...options?.extraOptions, value: stored });
  }

  public async deleteCookie(name: string, options?: CookieExtra<Record<string, unknown>>): Promise<void> {
    (await this.jar())[name].set({
      path: '/',
      ...options?.extraOptions,
      value: '',
      maxAge: 0,
      expires: new Date(0),
    });
  }

  public getValue<T = any>(key: string): T {
    return this._state.values.get(key) as T;
  }

  public setValue(key: string, value: any): void {
    this._state.values.set(key, value);
  }

  public setWebSocketValue(value: any): void {
    (this._context as { values?: unknown }).values = value;
  }

  public getWebSocketValue<T>(): T {
    return (this._context as { values?: unknown }).values as T;
  }

  public getRequestIp(): string | null {
    if (this._state.ip === undefined) {
      this._state.ip = this._context.server?.requestIP(this.req)?.address ?? null;
    }

    return this._state.ip;
  }

  public setResponseHeader(key: string, value: string): void {
    this.stagedHeaders()[key.toLowerCase()] = value;
  }

  public appendResponseHeader(key: string, value: string): void {
    const headers = this.stagedHeaders();
    const name = key.toLowerCase();
    const current = headers[name];

    headers[name] = current === undefined ? value : `${current}, ${value}`;
  }

  public stream(
    callback: StreamCallback<AsenaStreamWriter>,
    onError?: StreamErrorCallback<AsenaStreamWriter>,
  ): Response {
    return createStream('stream', callback, onError, { request: this.req });
  }

  public streamSSE(
    callback: StreamCallback<AsenaSSEStreamWriter>,
    onError?: StreamErrorCallback<AsenaSSEStreamWriter>,
  ): Response {
    return createStream('sse', callback, onError, { request: this.req });
  }

  public streamText(
    callback: StreamCallback<AsenaStreamWriter>,
    onError?: StreamErrorCallback<AsenaStreamWriter>,
  ): Response {
    return createStream('text', callback, onError, { request: this.req });
  }

  public html(data: string): Response {
    return new Response(data, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }

  public send(data: string | any, statusOrOptions?: SendOptions | number): Response {
    const { status = 200, headers = {} } =
      typeof statusOrOptions === 'number' ? { status: statusOrOptions } : (statusOrOptions ?? {});
    const responseHeaders = new Headers(headers);

    if (typeof data === 'string') {
      if (!responseHeaders.has('content-type')) responseHeaders.set('content-type', 'text/plain; charset=utf-8');

      return new Response(data, { status, headers: responseHeaders });
    }

    if (!responseHeaders.has('content-type')) responseHeaders.set('content-type', 'application/json');

    return new Response(JSON.stringify(data), { status, headers: responseHeaders });
  }

  public redirect(url: string): void {
    const response = this._context.redirect(url);

    this._state.redirected = response;

    return response as never;
  }

  private parsedBody(): unknown {
    return this._state.entered ? this._state.body : this._context.body;
  }

  private rawRequest(): Request {
    return (this._state.retained ?? this.req).clone();
  }

  private queries(): Record<string, unknown> {
    return this._state.query ?? this._context.query ?? {};
  }

  private async jar(): Promise<Jar> {
    const own = (this._context as { cookie?: Jar }).cookie;

    if (own) return own;

    this._state.jar ??= parseCookie(this._context.set, this.req.headers.get('cookie'));

    return this._state.jar as Promise<Jar>;
  }

  private stagedHeaders(): Record<string, string> {
    const set = this._context.set as { headers: Record<string, string> };

    return set.headers;
  }
}
