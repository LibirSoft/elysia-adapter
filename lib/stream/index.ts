import { AsyncLocalStorage } from 'node:async_hooks';
import type { AsenaSSEStreamWriter, AsenaStreamWriter } from '@asenajs/asena/adapter';
import type { StreamChunk } from './sse';
import { END, QueueSSEStreamWriter, QueueStreamWriter } from './writer';

export type StreamKind = 'stream' | 'text' | 'sse';

export type StreamCallback<W extends AsenaStreamWriter = AsenaStreamWriter> = (stream: W) => Promise<void>;

export type StreamErrorCallback<W extends AsenaStreamWriter = AsenaStreamWriter> = (
  error: Error,
  stream: W,
) => Promise<void>;

export interface StreamDeps {
  request: Request;
}

const HEADERS: Record<StreamKind, Record<string, string>> = {
  stream: {},
  text: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' },
  sse: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' },
};

export type EarlyFailure = (error: unknown) => Promise<Response>;

type StreamGenerator = AsyncGenerator<StreamChunk, Response | undefined>;

const streams = new WeakMap<Response, (fail?: EarlyFailure) => StreamGenerator>();

export const MISPLACED_STREAM_MESSAGE =
  'ElysiaAdapter: stream(), streamText() and streamSSE() can be returned only from a route handler';

export function isPendingStream(value: unknown): value is Response {
  return value instanceof Response && streams.has(value);
}

export function createStream(
  kind: StreamKind,
  callback: StreamCallback<AsenaStreamWriter> | StreamCallback<AsenaSSEStreamWriter>,
  onError: StreamErrorCallback<AsenaStreamWriter> | StreamErrorCallback<AsenaSSEStreamWriter> | undefined,
  deps: StreamDeps,
): Response {
  const writer = kind === 'sse' ? new QueueSSEStreamWriter() : new QueueStreamWriter(false);
  const placeholder = new Response(null, { status: 200, headers: HEADERS[kind] });
  const run = AsyncLocalStorage.snapshot();

  streams.set(placeholder, (fail) =>
    generate(
      writer,
      deps.request.signal,
      (outcome) =>
        run(() => produce(writer, callback as StreamCallback, onError as StreamErrorCallback | undefined, outcome)),
      fail,
    ),
  );

  return placeholder;
}

export function takeStream(response: unknown, fail?: EarlyFailure): StreamGenerator | undefined {
  if (!(response instanceof Response)) return undefined;

  const stream = streams.get(response);

  streams.delete(response);

  return stream?.(fail);
}

interface Outcome {
  failure?: { error: unknown };
}

async function produce(
  writer: QueueStreamWriter,
  callback: StreamCallback,
  onError: StreamErrorCallback | undefined,
  outcome: Outcome,
): Promise<void> {
  try {
    await callback(writer);
  } catch (thrown) {
    if (!onError) outcome.failure = { error: thrown };
    else {
      try {
        await onError(asError(thrown), writer);
      } catch (error) {
        outcome.failure = { error };
      }
    }
  } finally {
    await writer.close();
  }
}

async function* generate(
  writer: QueueStreamWriter,
  signal: AbortSignal,
  start: (outcome: Outcome) => Promise<void>,
  fail: EarlyFailure | undefined,
): StreamGenerator {
  const abort = () => writer.abort();
  const outcome: Outcome = {};
  let yielded = false;

  if (signal.aborted) writer.abort();
  else signal.addEventListener('abort', abort, { once: true });

  void start(outcome);

  try {
    for (;;) {
      const chunk = await writer.take();

      if (chunk === END) break;

      yielded = true;
      yield chunk;
    }

    if (!outcome.failure || writer.aborted) return undefined;

    // Elysia awaits the first next() outside its own try/catch: a rejection there reaches Bun's error page (B42).
    if (!yielded && fail) return await fail(outcome.failure.error);

    throw outcome.failure.error;
  } finally {
    signal.removeEventListener('abort', abort);
    writer.abort();
  }
}

function asError(thrown: unknown): Error {
  if (thrown instanceof Error) return thrown;

  const message = typeof thrown === 'string' ? thrown : 'ElysiaAdapter: a stream callback threw a non-Error value';

  return new Error(message, { cause: thrown });
}
