import { describe, expect, it } from 'bun:test';
import { ELYSIA_ADAPTER_ID } from '../../index';

describe('scaffold', () => {
  it('exports the context-adapter id from the package entry', () => {
    expect(ELYSIA_ADAPTER_ID).toBe('elysia-adapter');
  });
});
