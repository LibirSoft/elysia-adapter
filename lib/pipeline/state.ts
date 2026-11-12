import { ValidatedInput } from '@asenajs/asena/adapter';
import type { Context as ElysiaContext } from 'elysia';
import type { ElysiaContextWrapper } from '../ElysiaContextWrapper';

export interface Frame {
  done: Promise<unknown>;
  release: () => void;
}

export type Runner = <R>(fn: () => R) => R;

export interface RequestState {
  readonly context: ElysiaContext;
  wrapper?: ElysiaContextWrapper<any>;
  entered: boolean;
  readonly values: Map<string, unknown>;
  readonly frames: Frame[];
  run?: Runner;
  res?: Response;
  early?: Response;
  jar?: Promise<unknown>;
  input: ValidatedInput<any>;
  headers?: Record<string, string>;
  query?: Record<string, string | string[]>;
  params?: Record<string, string>;
  body?: unknown;
  retained?: Request;
  redirected?: Response;
  streamed?: Response;
  ip?: string | null;
}

const STATE = Symbol.for('asena.elysia-adapter.state');

type Carrier = ElysiaContext & { [STATE]?: RequestState };

export function stateOf(context: ElysiaContext): RequestState {
  const carrier = context as Carrier;

  return (carrier[STATE] ??= {
    context,
    entered: false,
    values: new Map(),
    frames: [],
    input: new ValidatedInput(),
  });
}

export type StagedHeaders = Record<string, string | string[]>;

export interface StagedSet {
  status?: number | string;
  headers: StagedHeaders;
}

export function stagedSet(context: ElysiaContext): StagedSet {
  return context.set as StagedSet;
}

const cookiesOf = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

export function appendStaged(headers: StagedHeaders, key: string, value: string): void {
  const name = key.toLowerCase();
  const current = headers[name];

  if (name === 'set-cookie') {
    const cookies = cookiesOf(current);

    // A streamed placeholder is staged by the handler glue and again by the unwind.
    if (!cookies.includes(value)) headers[name] = [...cookies, value];

    return;
  }

  headers[name] = current === undefined ? value : [current, value].flat().join(', ');
}

export function stageHeaders(headers: StagedHeaders, response: Response): void {
  for (const cookie of response.headers.getSetCookie()) appendStaged(headers, 'set-cookie', cookie);

  response.headers.forEach((value, key) => {
    if (key === 'set-cookie') return;

    const current = headers[key];

    if (key === 'vary' && typeof current === 'string') {
      const tokens = current.split(',').map((token) => token.trim().toLowerCase());
      const added = value.split(',').filter((token) => !tokens.includes(token.trim().toLowerCase()));

      if (added.length > 0) appendStaged(headers, key, added.map((token) => token.trim()).join(', '));

      return;
    }

    headers[key] = value;
  });
}

export function unstageHeaders(headers: StagedHeaders, response: Response): void {
  const cookies = response.headers.getSetCookie();

  if (cookies.length > 0) {
    const kept = cookiesOf(headers['set-cookie']).filter((cookie) => !cookies.includes(cookie));

    if (kept.length > 0) headers['set-cookie'] = kept;
    else delete headers['set-cookie'];
  }

  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie' && headers[key] === value) delete headers[key];
  });
}

export function peekState(context: ElysiaContext): RequestState | undefined {
  return (context as Carrier)[STATE];
}
