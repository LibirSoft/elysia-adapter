import { type BaseValidator, type InputTarget, VALIDATOR_METHODS, type ValidatorHandler } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import { type Context as ElysiaContext, getSchemaValidator, t, ValidationError as ElysiaValidationError } from 'elysia';
import { parseQueryFromURL } from 'elysia/parse-query';
import {
  applySchemaDefaults,
  cloneSchemaInput,
  type ElysiaTypeCheck,
  getSchemaProperties,
  hasElysiaMeta,
  hasType,
} from 'elysia/schema';
import { ValidationError } from '../errors';
import { stateOf } from '../pipeline/state';
import type { ValidationSchema } from '../types/ValidationSchema';
import { ELYSIA_ORDER, ELYSIA_TARGET, type ElysiaTarget } from './targets';

type LegacyTarget = 'json' | 'form' | 'query' | 'param' | 'header';

export interface LegacyValidatorOptions {
  cache: boolean;
  routeLabel: string;
  logger: ServerLogger;
}

export interface LegacyRouteHook extends Partial<Record<ElysiaTarget, ValidationSchema>> {
  transform?: (context: ElysiaContext) => void;
  beforeHandle?: (context: ElysiaContext) => void;
}

export interface PreparedLegacyValidator {
  schemas: LegacyRouteHook;
  perRequest?: (context: ElysiaContext) => Promise<void>;
  translate(error: unknown, context: ElysiaContext): unknown;
}

const INPUT_TARGET: Record<LegacyTarget, InputTarget> = {
  json: 'body',
  form: 'form',
  query: 'query',
  param: 'params',
  header: 'headers',
};

const elysiaTargetOf = (key: LegacyTarget): ElysiaTarget => ELYSIA_TARGET[INPUT_TARGET[key]];

const TYPEBOX_KIND = Symbol.for('TypeBox.Kind');

type Handlers = [LegacyTarget, ValidatorHandler<ValidationSchema>][];

function handlersOf(validator: BaseValidator<ValidationSchema>): Handlers {
  return (VALIDATOR_METHODS as LegacyTarget[])
    .filter((key) => typeof validator[key]?.handle === 'function')
    .map((key): [LegacyTarget, ValidatorHandler<ValidationSchema>] => [key, validator[key]])
    .sort(([a], [b]) => ELYSIA_ORDER.indexOf(elysiaTargetOf(a)) - ELYSIA_ORDER.indexOf(elysiaTargetOf(b)));
}

function assertDeclarable(handlers: Handlers, routeLabel: string): void {
  const keys = handlers.map(([key]) => key);

  if (keys.includes('json') && keys.includes('form')) {
    throw new Error(
      `ElysiaAdapter: ${routeLabel} declares both a json and a form validator, but Elysia validates one request ` +
        'body per route',
    );
  }

  const method = routeLabel.split(' ')[0];
  const body = keys.find((key) => key === 'json' || key === 'form');

  if (body && (method === 'GET' || method === 'HEAD')) {
    throw new Error(
      `ElysiaAdapter: ${routeLabel} declares a ${body} validator, but Elysia does not validate a request body on ` +
        'GET or HEAD',
    );
  }
}

async function resolveSchema(
  key: LegacyTarget,
  handler: ValidatorHandler<ValidationSchema>,
  { routeLabel, logger }: LegacyValidatorOptions,
): Promise<ValidationSchema | undefined> {
  const schema = await handler.handle();

  if (schema === undefined || schema === null) {
    logger.warn(`ElysiaAdapter: the validator of ${routeLabel} target '${key}' returned no schema; not validated`);

    return undefined;
  }

  if (typeof schema !== 'object' || !(TYPEBOX_KIND in schema)) {
    throw new Error(
      `ElysiaAdapter: the validator of ${routeLabel} target '${key}' returned a value that is not a TypeBox ` +
        "schema (Elysia's t)",
    );
  }

  return schema;
}

type ValidatorOptions = NonNullable<Parameters<typeof getSchemaValidator>[1]>;

type Coercion = Extract<NonNullable<ValidatorOptions['additionalCoerce']>, unknown[]>[number];

interface Structure {
  properties?: Record<string, ValidationSchema>;
  items?: ValidationSchema;
}

const objectString = (onlyFirst?: 'object'): Coercion => ({
  from: t.Object({}),
  to: (schema) => t.ObjectString((schema as Structure).properties ?? {}, schema),
  excludeRoot: true,
  ...(onlyFirst ? { onlyFirst } : {}),
});

const arrayOf = (wrap: typeof t.ArrayString, onlyFirst?: 'array', excludeRoot?: true): Coercion => ({
  from: t.Array(t.Any()),
  to: (schema) => wrap((schema as Structure).items ?? t.Any(), schema),
  ...(onlyFirst ? { onlyFirst } : {}),
  ...(excludeRoot ? { excludeRoot } : {}),
});

const STRING_TO_STRUCTURE: Coercion[] = [objectString(), arrayOf(t.ArrayString)];
const QUERY_COERCIONS: Coercion[] = [objectString(), arrayOf(t.ArrayQuery)];
const FORM_DATA_COERCIONS: Coercion[] = [objectString('object'), arrayOf(t.ArrayString, 'array', true)];
const PRIMITIVE_ROOT_COERCIONS: Coercion[] = [
  { from: t.Number(), to: (schema: object) => t.Numeric(schema), rootOnly: true },
  { from: t.Boolean(), to: (schema: object) => t.BooleanString(schema), rootOnly: true },
];

function validatorOptions(target: ElysiaTarget, schema: ValidationSchema): ValidatorOptions {
  switch (target) {
    case 'headers':
      return { dynamic: true, additionalProperties: true, coerce: true, additionalCoerce: STRING_TO_STRUCTURE };
    case 'params':
      return { dynamic: true, coerce: true, additionalCoerce: STRING_TO_STRUCTURE };
    case 'query':
      return { dynamic: true, normalize: true, coerce: true, additionalCoerce: QUERY_COERCIONS };
    case 'body':
      return {
        dynamic: true,
        normalize: true,
        additionalCoerce:
          hasType('File', schema) || hasType('Files', schema) ? FORM_DATA_COERCIONS : PRIMITIVE_ROOT_COERCIONS,
      };
  }
}

function parsedQuery(context: ElysiaContext, validator: ElysiaTypeCheck<ValidationSchema>): Record<string, unknown> {
  const url = context.request.url;
  const start = url.indexOf('?');

  if (start === -1) return Object.create(null);

  const arrays: Record<string, 1> = {};
  const objects: Record<string, 1> = {};

  for (const [key, value] of Object.entries(getSchemaProperties(validator.schema) ?? {})) {
    if (hasElysiaMeta('ArrayQuery', value)) arrays[key] = 1;
    if (hasElysiaMeta('ObjectString', value)) objects[key] = 1;
  }

  return parseQueryFromURL(url, start + 1, arrays, objects);
}

const decodeTargets = new WeakMap<object, ElysiaTarget>();

function decode(target: ElysiaTarget, validator: ElysiaTypeCheck<ValidationSchema>, value: unknown): unknown {
  try {
    return validator.Decode(value);
  } catch (error) {
    const thrown =
      (error as Error)?.constructor?.name === 'TransformDecodeError'
        ? ((error as { error?: unknown }).error ?? new ElysiaValidationError(target, validator, value))
        : error;

    if (thrown instanceof ElysiaValidationError) decodeTargets.set(thrown, target);

    throw thrown;
  }
}

function check(target: ElysiaTarget, schema: ValidationSchema, context: ElysiaContext, raw: unknown): unknown {
  const validator: ElysiaTypeCheck<ValidationSchema> = getSchemaValidator(schema, validatorOptions(target, schema));
  const input =
    target === 'query' ? parsedQuery(context, validator) : target === 'params' ? { ...(raw as object) } : raw;
  let value = cloneSchemaInput(input);

  if (validator.hasDefault) value = applySchemaDefaults(validator, value, target !== 'body');
  if (validator.Clean) value = validator.Clean(value);
  if (!validator.Check(value)) throw new ElysiaValidationError(target, validator, value);

  return decode(target, validator, value);
}

function failingTarget(schemas: LegacyRouteHook, context: ElysiaContext): ElysiaTarget | undefined {
  const state = stateOf(context);
  const raw: Record<ElysiaTarget, unknown> = {
    headers: state.headers,
    params: state.params,
    query: undefined,
    body: state.body,
  };

  return ELYSIA_ORDER.find((target) => {
    const schema = schemas[target];

    if (!schema) return false;

    try {
      check(target, schema, context, raw[target]);

      return false;
    } catch {
      return true;
    }
  });
}

function bodyInputOf(handlers: Handlers): InputTarget {
  return handlers.some(([key]) => key === 'json') ? 'body' : 'form';
}

function createTranslator(handlers: Handlers, schemas: LegacyRouteHook) {
  const targets = new Map(handlers.map(([key]) => [elysiaTargetOf(key), key]));

  return (error: unknown, context: ElysiaContext): unknown => {
    if (!(error instanceof ElysiaValidationError)) return error;

    const elysiaTarget =
      error.type === 'property'
        ? (decodeTargets.get(error) ?? failingTarget(schemas, context))
        : (error.type as ElysiaTarget);
    const target = elysiaTarget && targets.get(elysiaTarget);

    return target ? new ValidationError(target, error) : error;
  };
}

async function cachedHook(handlers: Handlers, options: LegacyValidatorOptions): Promise<LegacyRouteHook> {
  const hook: LegacyRouteHook = {};

  for (const [key, handler] of handlers) {
    let schema: ValidationSchema | undefined;

    try {
      schema = await resolveSchema(key, handler, options);
    } catch (error) {
      throw new Error(
        `Validator preparation failed for ${options.routeLabel} target '${key}': ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }

    if (schema) hook[elysiaTargetOf(key)] = schema;
  }

  if (hook.params) {
    hook.transform = (context) => {
      context.params = { ...context.params };
    };
  }

  if (hook.body) {
    const input = bodyInputOf(handlers);

    hook.beforeHandle = (context) => {
      stateOf(context).input.set(input, context.body);
    };
  }

  return hook;
}

function perRequestValidation(handlers: Handlers, options: LegacyValidatorOptions) {
  const input = bodyInputOf(handlers);

  return async (context: ElysiaContext): Promise<void> => {
    for (const [key, handler] of handlers) {
      const schema = await resolveSchema(key, handler, options);

      if (!schema) continue;

      const target = elysiaTargetOf(key);
      const value = check(target, schema, context, context[target]);

      if (target === 'body') {
        context.body = value;
        stateOf(context).input.set(input, value);
      }
    }
  };
}

export async function prepareLegacyValidator(
  validator: BaseValidator<ValidationSchema>,
  options: LegacyValidatorOptions,
): Promise<PreparedLegacyValidator> {
  const handlers = handlersOf(validator ?? {});

  assertDeclarable(handlers, options.routeLabel);

  if (options.cache) {
    const schemas = await cachedHook(handlers, options);

    return { schemas, translate: createTranslator(handlers, schemas) };
  }

  return {
    schemas: {},
    perRequest: perRequestValidation(handlers, options),
    translate: createTranslator(handlers, {}),
  };
}
