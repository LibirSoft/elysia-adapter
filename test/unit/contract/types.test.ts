import { describe, expect, it } from 'bun:test';
import type { RequestSchema } from '@asenajs/asena/adapter';
import { defineContext } from '../../../lib/defineContext';
import { ElysiaContextWrapper } from '../../../lib/ElysiaContextWrapper';

function typed<T>(): RequestSchema<unknown, T> {
  return { '~standard': { version: 1, vendor: 'types', validate: (value) => ({ value: value as T }) } };
}

describe('Context.define types', () => {
  it('types ctx.input from the schemas and keeps the wrapper surface', () => {
    const RouteContext = defineContext({ body: typed<{ name: string }>(), query: typed<{ count: number }>() });

    type Input = InstanceType<typeof RouteContext>['input'];

    const good: Input = { body: { name: 'ada' }, query: { count: 1 } };
    // @ts-expect-error a body field of the wrong type
    const wrongField: Input = { body: { name: 1 }, query: { count: 1 } };
    // @ts-expect-error a target the contract does not declare
    const extraTarget: Input = { body: { name: 'ada' }, query: { count: 1 }, params: {} };

    expect([good, wrongField, extraTarget]).toHaveLength(3);
    expect(Object.prototype.isPrototypeOf.call(ElysiaContextWrapper.prototype, RouteContext.prototype)).toBe(true);
  });
});
