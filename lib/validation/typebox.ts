import type { RequestSchema, SchemaIssue } from '@asenajs/asena/adapter';
import { getSchemaValidator, type Static, type TSchema, type UnwrapSchema } from 'elysia';

const TYPEBOX_KIND = Symbol.for('TypeBox.Kind');

const sources = new WeakMap<object, TSchema>();

export type TypeBoxRequestSchema<T extends TSchema> = RequestSchema<Static<T>, UnwrapSchema<T>>;

export const isTypeBoxSchema = (value: unknown): value is TSchema =>
  typeof value === 'object' && value !== null && TYPEBOX_KIND in value;

export const typeBoxSourceOf = (schema: object): TSchema | undefined => sources.get(schema);

function unescapePointer(segment: string): string | number {
  if (/^(?:0|[1-9]\d*)$/.test(segment)) return Number(segment);

  return segment.replaceAll('~1', '/').replaceAll('~0', '~');
}

export const pointerPath = (pointer: string): (string | number)[] =>
  pointer === '' ? [] : pointer.slice(1).split('/').map(unescapePointer);

// Elysia validates the TypeBox source itself on a route; validate() serves callers outside a route.
export function standardOf<T extends TSchema>(schema: T): TypeBoxRequestSchema<T> {
  let validator: ReturnType<typeof getSchemaValidator> | undefined;

  const standard: TypeBoxRequestSchema<T> = {
    '~standard': {
      version: 1,
      vendor: 'typebox',
      validate: (value) => {
        validator ??= getSchemaValidator(schema, { dynamic: true, normalize: true });

        if (validator.Check(value)) return { value: validator.Decode(value) as UnwrapSchema<T> };

        const issues: SchemaIssue[] = [...validator.Errors(value)].map((issue) => ({
          message: issue.message,
          path: pointerPath(issue.path),
        }));

        return { issues: issues.length > 0 ? issues : [{ message: 'Validation failed' }] };
      },
    },
  };

  sources.set(standard, schema);

  return standard;
}
