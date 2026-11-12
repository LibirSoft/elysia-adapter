import type { SSEMessage } from '@asenajs/asena/adapter';
import { sse } from 'elysia';

export interface SSEFrame {
  toSSE(): string;
}

export type StreamChunk = string | Uint8Array | SSEFrame;

const encoder = new TextEncoder();

export function formatFrame(message: SSEMessage): StreamChunk {
  if (message.data === undefined && message.comment === undefined) {
    throw new Error('ElysiaAdapter: writeSSE needs data or comment - a frame with neither would carry nothing');
  }

  const { comment, ...fields } = message;
  const frame = sse(definedOnly(fields) as never) as unknown as SSEFrame;
  const text = frame.toSSE();

  if (comment === undefined) return frame;

  const commentLines = comment
    .split(/\r\n|\r|\n/)
    .map((line) => `: ${line}\n`)
    .join('');

  return encoder.encode(commentLines + (text || '\n'));
}

function definedOnly(fields: Omit<SSEMessage, 'comment'>): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(fields)) if (value !== undefined) out[key] = value;

  return out;
}
