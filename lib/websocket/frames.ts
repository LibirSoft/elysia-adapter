import type { WebSocketData } from '@asenajs/asena/web-socket';
import type { ServerWebSocket } from 'bun';

type BinaryFrame = Buffer | ArrayBuffer | Uint8Array | Blob;

export type RestoredFrame = string | BinaryFrame;

export type RawSocket = ServerWebSocket<WebSocketData<unknown>>;

function isBinary(value: unknown): value is BinaryFrame {
  return ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Blob;
}

// Elysia JSON-parses text frames before any handler runs (B39); the contract hands onMessage a string.
export function restoreTextFrame(message: unknown): RestoredFrame {
  if (typeof message === 'string' || isBinary(message)) return message;

  if (typeof message === 'number' || typeof message === 'boolean') return String(message);
  if (message === null) return 'null';

  return JSON.stringify(message);
}

export function rawOf(ws: unknown): RawSocket {
  return (ws as { raw?: RawSocket }).raw ?? (ws as RawSocket);
}
