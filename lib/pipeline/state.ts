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
  query?: Record<string, unknown>;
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

export interface StagedSet {
  status?: number | string;
  headers: Record<string, string>;
}

export function stagedSet(context: ElysiaContext): StagedSet {
  return context.set as StagedSet;
}

export function peekState(context: ElysiaContext): RequestState | undefined {
  return (context as Carrier)[STATE];
}
