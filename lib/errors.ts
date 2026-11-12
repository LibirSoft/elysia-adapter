import {
  HttpException,
  VALIDATION_ERROR,
  type ValidationErrorLike,
  type ValidationIssue,
} from '@asenajs/asena/adapter';
import type { ValidationError as ElysiaValidationError } from 'elysia';

const CARRIED = Symbol.for('asena.elysia-adapter.carried');

function unescapePointer(segment: string): string | number {
  if (/^(?:0|[1-9]\d*)$/.test(segment)) return Number(segment);

  return segment.replaceAll('~1', '/').replaceAll('~0', '~');
}

function issuesOf(cause: ElysiaValidationError): ValidationIssue[] {
  const issues = cause.all.map((issue) => ({
    path: issue.path === '' ? [] : issue.path.slice(1).split('/').map(unescapePointer),
    message: issue.message,
    ...('type' in issue && issue.type !== undefined && { code: String(issue.type) }),
  }));

  return issues.length > 0 ? issues : [{ path: [], message: cause.valueError?.message ?? 'Validation failed' }];
}

export class ValidationError extends HttpException implements ValidationErrorLike {
  public readonly [VALIDATION_ERROR] = true as const;

  public readonly target: string;

  public readonly issues: ValidationIssue[];

  public override readonly cause: ElysiaValidationError;

  public constructor(target: string, cause: ElysiaValidationError) {
    const issues = issuesOf(cause);

    super(400, { error: 'Validation failed', target, issues });
    this.name = 'ValidationError';
    this.target = target;
    this.issues = issues;
    this.cause = cause;
  }
}

export class NullishThrowCarrier extends Error {
  public readonly [CARRIED]: null | undefined;

  public constructor(value: null | undefined) {
    super(`ElysiaAdapter: a handler threw ${String(value)}`);
    this.name = 'NullishThrowCarrier';
    this[CARRIED] = value;
  }
}

export function carry(thrown: unknown): unknown {
  if (thrown === null) return new NullishThrowCarrier(null);
  if (thrown === undefined) return new NullishThrowCarrier(undefined);

  return thrown;
}

export function uncarry(error: unknown): unknown {
  return error instanceof NullishThrowCarrier ? error[CARRIED] : error;
}

export async function carried<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (thrown) {
    throw carry(thrown);
  }
}
