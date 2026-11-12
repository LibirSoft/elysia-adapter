import {
  ContractValidationError,
  HttpException,
  type InputTarget,
  type RequestSchema,
  type RequestSchemas,
  type SchemaIssue,
} from '@asenajs/asena/adapter';
import { type Context as ElysiaContext, type TSchema, ValidationError } from 'elysia';
import type { RouteTable } from '../pipeline/routes';
import { stateOf } from '../pipeline/state';
import { ELYSIA_TARGET, type ElysiaTarget } from './targets';
import { pointerPath, typeBoxSourceOf } from './typebox';

export interface ElysiaRouteSchemas extends Partial<Record<ElysiaTarget, RequestSchema | TSchema>> {
  transform?: (context: ElysiaContext) => void;
}

const issueLists = new WeakMap<object, readonly SchemaIssue[]>();

function keepingIssues(schema: RequestSchema): RequestSchema {
  const standard = schema['~standard'];

  return {
    '~standard': {
      version: 1,
      vendor: standard.vendor,
      ...(standard.types && { types: standard.types }),
      validate: async (value) => {
        const result = await standard.validate(value);
        const [first] = result.issues ?? [];

        if (first !== null && typeof first === 'object') issueLists.set(first, result.issues);

        return result;
      },
    },
  };
}

export function contractRouteSchemas(contract: Readonly<RequestSchemas>): ElysiaRouteSchemas {
  const schemas: ElysiaRouteSchemas = {};

  for (const [target, schema] of Object.entries(contract) as [InputTarget, RequestSchema | undefined][]) {
    if (schema) schemas[ELYSIA_TARGET[target]] = typeBoxSourceOf(schema) ?? keepingIssues(schema);
  }

  // Elysia applies TypeBox defaults onto context.params in place; Bun's route params object rejects that (500).
  if (contract.params && typeBoxSourceOf(contract.params)) {
    schemas.transform = (context) => {
      context.params = { ...context.params };
    };
  }

  return schemas;
}

function typeBoxIssues(error: ValidationError): SchemaIssue[] {
  const issues = error.all.map((issue) => ({ message: issue.message, path: pointerPath(issue.path) }));

  return issues.length > 0 ? issues : [{ message: error.valueError?.message ?? 'Validation failed' }];
}

export function createContractTranslator(routes: RouteTable) {
  return (error: unknown, context: ElysiaContext): unknown => {
    if (!(error instanceof ValidationError)) return error;

    const contract = routes.match(context)?.contract;

    if (!contract) return error;

    const type = error.type as ElysiaTarget;
    const target: InputTarget = type === 'body' && contract.form && !contract.body ? 'form' : type;
    const schema = contract[target];

    if (schema && typeBoxSourceOf(schema)) return new ContractValidationError(target, typeBoxIssues(error));

    const first = error.valueError as unknown;
    const issues =
      first !== null && typeof first === 'object'
        ? (issueLists.get(first) ?? [first as SchemaIssue])
        : [{ message: error.message }];

    return new ContractValidationError(target, issues);
  };
}

const JSON_MEDIA = /^application\/(?:json|[^;]+\+json)$/;
const FORM_MEDIA = new Set(['multipart/form-data', 'application/x-www-form-urlencoded']);

const mediaTypeOf = (request: Request): string =>
  (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();

export function isPlusJson(request: Request): boolean {
  const media = mediaTypeOf(request);

  return media !== 'application/json' && JSON_MEDIA.test(media);
}

export async function parsePlusJson(context: ElysiaContext): Promise<unknown> {
  if (!isPlusJson(context.request)) return undefined;

  const text = await context.request.text();

  return text === '' ? undefined : JSON.parse(text);
}

async function hasUnparsedBody(context: ElysiaContext): Promise<boolean> {
  const request = stateOf(context).retained ?? context.request;

  if (request.body === null || request.bodyUsed) return false;

  return (await request.clone().arrayBuffer()).byteLength > 0;
}

export function assertBodyContractMethod(
  contract: Readonly<RequestSchemas> | undefined,
  method: string,
  label: string,
): void {
  if (!contract?.body && !contract?.form) return;
  if (method !== 'GET' && method !== 'HEAD') return;

  throw new Error(
    `ElysiaAdapter: ${label} declares a body or form contract, but Elysia does not validate a request body on GET ` +
      'or HEAD',
  );
}

export function createBodyRules(contract: Readonly<RequestSchemas>) {
  return async (context: ElysiaContext): Promise<void> => {
    const media = mediaTypeOf(context.request);

    if (contract.form && !FORM_MEDIA.has(media)) {
      throw new HttpException(415, 'Expected a form request body');
    }

    if (!contract.body || JSON_MEDIA.test(media)) return;

    if (context.body !== undefined || (await hasUnparsedBody(context))) {
      throw new HttpException(415, 'Expected a JSON request body');
    }
  };
}

export function fillValidatedInput(context: ElysiaContext, contract: Readonly<RequestSchemas>): void {
  const state = stateOf(context);
  const values: Record<ElysiaTarget, unknown> = {
    body: context.body,
    query: context.query,
    params: context.params,
    headers: context.headers,
  };

  for (const target of Object.keys(contract) as InputTarget[]) {
    if (contract[target]) state.input.set(target, values[ELYSIA_TARGET[target]]);
  }

  state.input.complete();
}
