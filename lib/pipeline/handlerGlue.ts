import type { AsenaHandler, ContractContextClass } from '@asenajs/asena/adapter';
import type { Context as ElysiaContext } from 'elysia';
import { ElysiaContextWrapper } from '../ElysiaContextWrapper';

type WrapperClass = new (context: ElysiaContext) => ElysiaContextWrapper<any>;

export function createWrapper(context: ElysiaContext, contextClass?: ContractContextClass): ElysiaContextWrapper<any> {
  const Wrapper = (contextClass ?? ElysiaContextWrapper) as unknown as WrapperClass;

  return new Wrapper(context);
}

export function createHandlerGlue(handler: AsenaHandler<any>, contextClass?: ContractContextClass) {
  return (context: ElysiaContext) => handler(createWrapper(context, contextClass));
}
