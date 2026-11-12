import {
  ASENA_CONTEXT_ADAPTER,
  ASENA_CONTEXT_CONTRACT,
  defineRequestSchemas,
  type ExactRequestSchemas,
  type InferInputs,
  type RequestSchemas,
} from '@asenajs/asena/adapter';
import { ELYSIA_ADAPTER_ID } from './constants';
import { ElysiaContextWrapper } from './ElysiaContextWrapper';

export interface DefinedContext<S extends RequestSchemas> {
  new (...args: ConstructorParameters<typeof ElysiaContextWrapper>): ElysiaContextWrapper<InferInputs<S>>;
  readonly [ASENA_CONTEXT_CONTRACT]: Readonly<S>;
  readonly [ASENA_CONTEXT_ADAPTER]: string;
}

export function defineContext<const S extends RequestSchemas>(schemas: ExactRequestSchemas<S>): DefinedContext<S> {
  const contract = defineRequestSchemas(schemas);

  return class RouteContext extends ElysiaContextWrapper<InferInputs<S>> {
    public static readonly [ASENA_CONTEXT_CONTRACT] = contract;
    public static readonly [ASENA_CONTEXT_ADAPTER] = ELYSIA_ADAPTER_ID;
  };
}
