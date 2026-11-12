import type { AsenaSSEStreamWriter, AsenaStreamWriter } from '@asenajs/asena/adapter';
import { notImplemented } from '../utils/notImplemented';

export type StreamKind = 'stream' | 'text' | 'sse';

export type StreamCallback<W extends AsenaStreamWriter = AsenaStreamWriter> = (stream: W) => Promise<void>;

export type StreamErrorCallback<W extends AsenaStreamWriter = AsenaStreamWriter> = (
  error: Error,
  stream: W,
) => Promise<void>;

export interface StreamDeps {
  request: Request;
}

export function createStream(
  _kind: StreamKind,
  _callback: StreamCallback<AsenaStreamWriter> | StreamCallback<AsenaSSEStreamWriter>,
  _onError: StreamErrorCallback<AsenaStreamWriter> | StreamErrorCallback<AsenaSSEStreamWriter> | undefined,
  _deps: StreamDeps,
): Response {
  return notImplemented('createStream', 'WP-10');
}

export function takeStream(_response: unknown): AsyncGenerator<unknown> | undefined {
  return undefined;
}
