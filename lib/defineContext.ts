import {
  ASENA_CONTEXT_ADAPTER,
  ASENA_CONTEXT_CONTRACT,
  defineRequestSchemas,
  type InferInputs,
  type InputTarget,
  type RequestSchema,
  type RequestSchemas,
} from '@asenajs/asena/adapter';
import type { TSchema } from 'elysia';
import { ELYSIA_ADAPTER_ID } from './constants';
import { ElysiaContextWrapper } from './ElysiaContextWrapper';
import { isTypeBoxSchema, standardOf, type TypeBoxRequestSchema } from './validation/typebox';

export type ContractSchema = RequestSchema | TSchema;

export type ContractSchemas = Partial<Record<InputTarget, ContractSchema>>;

export type ExactContractSchemas<S extends ContractSchemas> = S & Record<Exclude<keyof S, InputTarget>, never>;

export type StandardContract<S extends ContractSchemas> = {
  [K in keyof S]: S[K] extends RequestSchema ? S[K] : S[K] extends TSchema ? TypeBoxRequestSchema<S[K]> : never;
};

export interface DefinedContext<S extends RequestSchemas> {
  new (...args: ConstructorParameters<typeof ElysiaContextWrapper>): ElysiaContextWrapper<InferInputs<S>>;
  readonly [ASENA_CONTEXT_CONTRACT]: Readonly<S>;
  readonly [ASENA_CONTEXT_ADAPTER]: string;
}

function standardize(schemas: ContractSchemas): RequestSchemas {
  if (!schemas || typeof schemas !== 'object') return schemas as never;

  return Object.fromEntries(
    Object.entries(schemas).map(([target, schema]) => [target, isTypeBoxSchema(schema) ? standardOf(schema) : schema]),
  );
}

export function defineContext<const S extends ContractSchemas>(
  schemas: ExactContractSchemas<S>,
): DefinedContext<StandardContract<S>> {
  const contract = defineRequestSchemas(standardize(schemas) as never) as Readonly<StandardContract<S>>;

  return class RouteContext extends ElysiaContextWrapper<InferInputs<StandardContract<S>>> {
    public static readonly [ASENA_CONTEXT_CONTRACT] = contract;
    public static readonly [ASENA_CONTEXT_ADAPTER] = ELYSIA_ADAPTER_ID;
  };
}
