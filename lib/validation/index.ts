import type { BaseValidator } from '@asenajs/asena/adapter';
import type { ServerLogger } from '@asenajs/asena/logger';
import type { Context as ElysiaContext } from 'elysia';
import type { ValidationSchema } from '../types/ValidationSchema';
import { notImplemented } from '../utils/notImplemented';

export * from './contract';

export interface LegacyValidatorOptions {
  cache: boolean;
  routeLabel: string;
  logger: ServerLogger;
}

export interface PreparedLegacyValidator {
  schemas: Partial<Record<'body' | 'query' | 'params' | 'headers', ValidationSchema>>;
  perRequest?: (context: ElysiaContext) => unknown;
  translate(error: unknown, context: ElysiaContext): unknown;
}

export function prepareLegacyValidator(
  _validator: BaseValidator<ValidationSchema>,
  _options: LegacyValidatorOptions,
): Promise<PreparedLegacyValidator> {
  return notImplemented('prepareLegacyValidator', 'WP-08');
}
