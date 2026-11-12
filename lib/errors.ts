const CARRIED = Symbol.for('asena.elysia-adapter.carried');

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
