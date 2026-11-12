import type { InputTarget } from '@asenajs/asena/adapter';

export type ElysiaTarget = 'body' | 'query' | 'params' | 'headers';

export const ELYSIA_TARGET: Record<InputTarget, ElysiaTarget> = {
  body: 'body',
  form: 'body',
  query: 'query',
  params: 'params',
  headers: 'headers',
};

export const ELYSIA_ORDER: readonly ElysiaTarget[] = ['headers', 'params', 'query', 'body'];
