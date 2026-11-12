import { ValidatedInput, type AsenaContext, type InputMap, type SendOptions } from '@asenajs/asena/adapter';
import type { Context as ElysiaContext } from 'elysia';
import { notImplemented } from './utils/notImplemented';

export class ElysiaContextWrapper<I extends InputMap = Record<never, never>> implements AsenaContext<
  Request,
  Response
> {
  public res: Response;

  private readonly _context: ElysiaContext;

  public constructor(context: ElysiaContext) {
    this._context = context;
  }

  public get context(): ElysiaContext {
    return this._context;
  }

  public get req(): Request {
    return this._context.request;
  }

  public get input(): Readonly<I> {
    return new ValidatedInput<I>().input;
  }

  public get headers(): Record<string, string> {
    return notImplemented('AsenaContext.headers', 'WP-03');
  }

  public getParam(name: string): string {
    return this._context.params?.[name];
  }

  public async getBody<U>(): Promise<U> {
    return this._context.body as U;
  }

  public async getParseBody(): Promise<any> {
    return notImplemented('AsenaContext.getParseBody', 'WP-03');
  }

  public async getArrayBuffer(): Promise<ArrayBuffer> {
    return notImplemented('AsenaContext.getArrayBuffer', 'WP-03');
  }

  public async getBlob(): Promise<Blob> {
    return notImplemented('AsenaContext.getBlob', 'WP-03');
  }

  public async getFormData(): Promise<FormData> {
    return notImplemented('AsenaContext.getFormData', 'WP-03');
  }

  public async getQuery(_query: string): Promise<string | undefined> {
    return notImplemented('AsenaContext.getQuery', 'WP-03');
  }

  public async getQueryAll(_query: string): Promise<string[]> {
    return notImplemented('AsenaContext.getQueryAll', 'WP-03');
  }

  public getAllQueries(): Record<string, string | string[]> {
    return notImplemented('AsenaContext.getAllQueries', 'WP-03');
  }

  public async getCookie(_name: string, _secret?: string | BufferSource): Promise<string | false> {
    return notImplemented('AsenaContext.getCookie', 'WP-03');
  }

  public async setCookie(_name: string, _value: string): Promise<void> {
    return notImplemented('AsenaContext.setCookie', 'WP-03');
  }

  public async deleteCookie(_name: string): Promise<void> {
    return notImplemented('AsenaContext.deleteCookie', 'WP-03');
  }

  public getValue<T = any>(_key: string): T {
    return notImplemented('AsenaContext.getValue', 'WP-03');
  }

  public setValue(_key: string, _value: any): void {
    notImplemented('AsenaContext.setValue', 'WP-03');
  }

  public setWebSocketValue(_value: any): void {
    notImplemented('AsenaContext.setWebSocketValue', 'WP-03');
  }

  public getWebSocketValue<T>(): T {
    return notImplemented('AsenaContext.getWebSocketValue', 'WP-03');
  }

  public stream(): Response {
    return notImplemented('AsenaContext.stream', 'WP-10');
  }

  public streamSSE(): Response {
    return notImplemented('AsenaContext.streamSSE', 'WP-10');
  }

  public streamText(): Response {
    return notImplemented('AsenaContext.streamText', 'WP-10');
  }

  public html(_data: string): Response {
    return notImplemented('AsenaContext.html', 'WP-03');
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

  public redirect(_url: string): void {
    notImplemented('AsenaContext.redirect', 'WP-03');
  }
}
