import { type BaseValidator, type InputTarget, VALIDATOR_METHODS, type ValidatorHandler } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import { type Context as ElysiaContext, getSchemaValidator, ValidationError as ElysiaValidationError } from 'elysia';
import { applySchemaDefaults, cloneSchemaInput, type ElysiaTypeCheck } from 'elysia/schema';
import { ValidationError } from '../errors';
import { stateOf } from '../pipeline/state';
import type { ValidationSchema } from '../types/ValidationSchema';

type LegacyTarget = 'json' | 'form' | 'query' | 'param' | 'header';

type ElysiaTarget = 'body' | 'query' | 'params' | 'headers';

export interface LegacyValidatorOptions {
  cache: boolean;
  routeLabel: string;
  logger: ServerLogger;
}

export interface LegacyRouteHook extends Partial<Record<ElysiaTarget, ValidationSchema>> {
  beforeHandle?: (context: ElysiaContext) => void;
}

export interface PreparedLegacyValidator {
  schemas: LegacyRouteHook;
  perRequest?: (context: ElysiaContext) => Promise<void>;
  translate(error: unknown, context: ElysiaContext): unknown;
}

const ELYSIA_TARGET: Record<LegacyTarget, ElysiaTarget> = {
  json: 'body',
  form: 'body',
  query: 'query',
  param: 'params',
  header: 'headers',
};

const ELYSIA_ORDER: readonly ElysiaTarget[] = ['headers', 'params', 'query', 'body'];

const TYPEBOX_KIND = Symbol.for('TypeBox.Kind');

type Handlers = [LegacyTarget, ValidatorHandler<ValidationSchema>][];

function handlersOf(validator: BaseValidator<ValidationSchema>): Handlers {
  return (VALIDATOR_METHODS as LegacyTarget[])
    .filter((key) => typeof validator[key]?.handle === 'function')
    .map((key): [LegacyTarget, ValidatorHandler<ValidationSchema>] => [key, validator[key]])
    .sort(([a], [b]) => ELYSIA_ORDER.indexOf(ELYSIA_TARGET[a]) - ELYSIA_ORDER.indexOf(ELYSIA_TARGET[b]));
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

function check(target: ElysiaTarget, schema: ValidationSchema, raw: unknown): unknown {
  const validator: ElysiaTypeCheck<ValidationSchema> = getSchemaValidator(schema, {
    dynamic: true,
    normalize: true,
    coerce: target !== 'body',
  });
  let value = cloneSchemaInput(raw);

  if (validator.hasDefault) value = applySchemaDefaults(validator, value, target !== 'body');
  if (validator.Clean) value = validator.Clean(value);
  if (!validator.Check(value)) throw new ElysiaValidationError(target, validator, value);

  return validator.Decode(value);
}

function bodyInputOf(handlers: Handlers): InputTarget {
  return handlers.some(([key]) => key === 'json') ? 'body' : 'form';
}

function createTranslator(handlers: Handlers) {
  const targets = new Map(handlers.map(([key]) => [ELYSIA_TARGET[key], key]));

  return (error: unknown): unknown => {
    if (!(error instanceof ElysiaValidationError)) return error;

    const target = targets.get(error.type as ElysiaTarget);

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

    if (schema) hook[ELYSIA_TARGET[key]] = schema;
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

      const target = ELYSIA_TARGET[key];
      const value = check(target, schema, context[target]);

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

  const translate = createTranslator(handlers);

  if (options.cache) return { schemas: await cachedHook(handlers, options), translate };

  return { schemas: {}, perRequest: perRequestValidation(handlers, options), translate };
}
