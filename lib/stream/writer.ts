import type { AsenaSSEStreamWriter, AsenaStreamWriter, SSEMessage } from '@asenajs/asena/adapter';
import { formatFrame, type StreamChunk } from './sse';

interface Pending {
  chunk: StreamChunk;
  taken: () => void;
}

export const END = Symbol('asena.elysia-adapter.stream-end');

const encoder = new TextEncoder();

export class QueueStreamWriter implements AsenaStreamWriter {
  private readonly queue: Pending[] = [];

  private readonly abortListeners: (() => void | Promise<void>)[] = [];

  private wake?: () => void;

  private _aborted = false;

  private _closed = false;

  public constructor(private readonly encodeText: boolean) {}

  public get aborted(): boolean {
    return this._aborted;
  }

  public get closed(): boolean {
    return this._closed;
  }

  public write(input: Uint8Array | string): Promise<void> {
    return this.push(typeof input === 'string' && this.encodeText ? encoder.encode(input) : input);
  }

  public writeln(input: string): Promise<void> {
    return this.write(`${input}\n`);
  }

  public close(): Promise<void> {
    if (!this._aborted) this._closed = true;

    this.signal();

    return Promise.resolve();
  }

  public async pipe(body: ReadableStream): Promise<void> {
    const reader = body.getReader();

    try {
      for (;;) {
        if (this.ended) {
          await reader.cancel().catch(() => undefined);

          return;
        }

        const { done, value } = await reader.read();

        if (done) return;

        await this.write(typeof value === 'string' ? value : toBytes(value));
      }
    } finally {
      reader.releaseLock();
    }
  }

  public onAbort(listener: () => void | Promise<void>): void {
    if (this._aborted) {
      runListener(listener);

      return;
    }

    this.abortListeners.push(listener);
  }

  public abort(): void {
    if (this._aborted || this._closed) return;

    this._aborted = true;

    for (const listener of this.abortListeners.splice(0)) runListener(listener);

    for (const pending of this.queue.splice(0)) pending.taken();

    this.signal();
  }

  public async take(): Promise<StreamChunk | typeof END> {
    for (;;) {
      if (this._aborted) return END;

      const next = this.queue.shift();

      if (next) {
        next.taken();

        return next.chunk;
      }

      if (this._closed) return END;

      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }

  protected push(chunk: StreamChunk): Promise<void> {
    if (this.ended) return Promise.resolve();

    return new Promise<void>((taken) => {
      this.queue.push({ chunk, taken });
      this.signal();
    });
  }

  private get ended(): boolean {
    return this._closed || this._aborted;
  }

  private signal(): void {
    const wake = this.wake;

    this.wake = undefined;
    wake?.();
  }
}

export class QueueSSEStreamWriter extends QueueStreamWriter implements AsenaSSEStreamWriter {
  public constructor() {
    super(true);
  }

  public async writeSSE(message: SSEMessage): Promise<void> {
    await this.push(formatFrame(message));
  }
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);

  throw new TypeError('ElysiaAdapter: pipe() accepts a ReadableStream of strings or bytes only');
}

function runListener(listener: () => void | Promise<void>): void {
  try {
    Promise.resolve(listener()).catch(() => undefined);
  } catch {
    return;
  }
}
