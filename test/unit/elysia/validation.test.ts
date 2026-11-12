import { afterEach, describe, expect, it } from 'bun:test';
import { HttpException } from '@asenajs/asena/adapter';
import { Elysia, ParseError, ValidationError } from 'elysia';
import { listen, stopAll, urlOf } from './helpers';

afterEach(stopAll);

interface Seen {
  order: string[];
  calls: number;
}

function standard(label: string, seen: Seen, fail: boolean, path: PropertyKey[] = ['name']): never {
  return {
    '~standard': {
      version: 1 as const,
      vendor: 'fact',
      validate: async (value: unknown) => {
        seen.order.push(label);
        seen.calls++;

        return fail
          ? {
              issues: [
                { message: `${label} failed`, path },
                { message: 'second', path: ['b'] },
              ],
            }
          : { value };
      },
    },
  } as never;
}

const JSON_INIT = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };

describe('Elysia 1.4.32 Standard Schema validation', () => {
  it('[B35] validates headers -> params -> query -> body and stops at the first failing target', async () => {
    const seen: Seen = { order: [], calls: 0 };
    const app = listen(
      new Elysia()
        .onError(({ error }) => new Response((error as ValidationError).type, { status: 400 }))
        .post('/v/:id', () => 'ok', {
          body: standard('body', seen, true),
          query: standard('query', seen, true),
          params: standard('params', seen, false),
          headers: standard('headers', seen, false),
        }),
    );
    const response = await fetch(urlOf(app, '/v/1'), JSON_INIT);

    expect(await response.text()).toBe('query');
    expect(seen.order).toEqual(['headers', 'params', 'query']);
  });

  it('[B35] valueError is the first raw issue; .all validates again and, for an async schema, lists nothing', async () => {
    const seen: Seen = { order: [], calls: 0 };
    let caught: ValidationError | undefined;
    const app = listen(
      new Elysia()
        .onError(({ error }) => {
          caught = error as unknown as ValidationError;

          return new Response('x', { status: 400 });
        })
        .post('/v', () => 'ok', { body: standard('body', seen, true, ['a', 0, 'x.y']) }),
    );

    await fetch(urlOf(app, '/v'), JSON_INIT);

    expect(caught?.valueError as unknown).toEqual({ message: 'body failed', path: ['a', 0, 'x.y'] });
    expect(seen.calls).toBe(1);
    expect(caught?.all).toEqual([]);
    expect(seen.calls).toBe(2);
  });

  it('[B35] an empty body is validated as undefined', async () => {
    let validated: unknown = 'not called';
    const app = listen(
      new Elysia().post('/v', () => 'ok', {
        body: {
          '~standard': {
            version: 1,
            vendor: 'fact',
            validate: (value: unknown) => {
              validated = value;

              return { value };
            },
          },
        } as never,
      }),
    );

    await fetch(urlOf(app, '/v'), { method: 'POST', headers: { 'content-type': 'application/json' } });

    expect(validated).toBeUndefined();
  });

  it('[B34] an HttpException thrown in a parse hook reaches onError as a ParseError', async () => {
    let caught: unknown;
    const app = listen(
      new Elysia()
        .onError(({ error }) => {
          caught = error;

          return new Response('x', { status: 400 });
        })
        .onParse(() => {
          throw new HttpException(415, 'Expected a JSON request body');
        })
        .post('/v', () => 'ok'),
    );

    await fetch(urlOf(app, '/v'), { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });

    expect(caught).toBeInstanceOf(ParseError);
  });
});
