import type { BaseMiddleware, ContractContextClass, RequestSchemas } from '@asenajs/asena/adapter';
import type { Context as ElysiaContext } from 'elysia';
import { ElysiaContextWrapper } from '../ElysiaContextWrapper';
import { stateOf } from './state';

type WrapperClass = new (context: ElysiaContext) => ElysiaContextWrapper<any>;

export interface RouteEntry {
  contextClass?: ContractContextClass;
  contract?: Readonly<RequestSchemas>;
  middlewares?: readonly BaseMiddleware[];
}

export class RouteTable {
  private readonly entries = new Map<string, RouteEntry>();

  public add(method: string, path: string, entry: RouteEntry): void {
    this.entries.set(`${method.toUpperCase()} ${path}`, entry);
  }

  public find(method: string, pattern: string | undefined): RouteEntry | undefined {
    if (!pattern) return undefined;

    const upper = method.toUpperCase();

    return (
      this.entries.get(`${upper} ${pattern}`) ??
      (upper === 'HEAD' ? this.entries.get(`GET ${pattern}`) : undefined) ??
      this.entries.get(`ALL ${pattern}`)
    );
  }

  public match(context: ElysiaContext): RouteEntry | undefined {
    return this.find(context.request.method, (context as { route?: string }).route);
  }
}

export function wrapperOf(context: ElysiaContext, routes?: RouteTable): ElysiaContextWrapper<any> {
  const state = stateOf(context);

  if (state.wrapper) return state.wrapper;

  const entry = routes?.match(context);
  const Wrapper = (entry?.contextClass ?? ElysiaContextWrapper) as unknown as WrapperClass;

  return new Wrapper(context);
}
