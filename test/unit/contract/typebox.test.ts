import { afterEach, describe, expect, it } from 'bun:test';
import { ASENA_CONTEXT_CONTRACT } from '@asenajs/asena/adapter';
import { t } from 'elysia';
import { defineContext } from '../../../lib/defineContext';
import { route, startAdapter, stopAdapters } from '../support/adapter';
import { object, probe } from './schemas';

afterEach(stopAdapters);

const JSON_HEADERS = { 'content-type': 'application/json' };

function contractRoute(method: string, path: string, schemas: object) {
  const Context = defineContext(schemas as never);

  return route(method, path, (ctx: any) => ctx.send({ input: ctx.input }), {
    contextClass: Context as never,
    contextContract: Context[ASENA_CONTEXT_CONTRACT],
  });
}

const user = {
  params: t.Object({ id: t.Numeric() }),
  query: t.Object({ dry: t.Optional(t.Boolean()), page: t.Number({ default: 1 }) }),
  headers: t.Object({ 'x-tenant': t.String({ minLength: 1 }) }),
  body: t.Object({
    name: t.String({ minLength: 3 }),
    tags: t.Array(t.String(), { default: [] }),
    address: t.Object({ zip: t.String({ minLength: 3 }) }),
  }),
};

const startUser = () =>
  startAdapter((adapter) => {
    adapter.registerRoute(contractRoute('POST', '/users/:id', user));
  });

const post = (app: Awaited<ReturnType<typeof startUser>>, path: string, body: unknown, headers = {}) =>
  app.fetch(path, { method: 'POST', headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body) });

describe('route context contracts on TypeBox schemas', () => {
  it('fills ctx.input with the values Elysia coerced, defaulted and cleaned', async () => {
    const app = await startUser();
    const response = await post(
      app,
      '/users/7?dry=true',
      { name: 'ada', address: { zip: '34000' }, extra: 1 },
      { 'x-tenant': 'acme', 'x-other': 'kept-out' },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      input: {
        params: { id: 7 },
        query: { dry: true, page: 1 },
        headers: expect.objectContaining({ 'x-tenant': 'acme' }),
        body: { name: 'ada', tags: [], address: { zip: '34000' } },
      },
    });
  });

  it('answers 400 with the failing target and a path for each target', async () => {
    const app = await startUser();
    const valid = { name: 'ada', address: { zip: '34000' } };
    const tenant = { 'x-tenant': 'acme' };
    const read = async (response: Response) => {
      const body = (await response.json()) as { error: string; target: string; issues: { path: unknown[] }[] };

      return [response.status, body.error, body.target, body.issues[0]?.path];
    };

    expect(await read(await post(app, '/users/7', { ...valid, name: 'a' }, tenant))).toEqual([
      400,
      'Validation failed',
      'body',
      ['name'],
    ]);
    expect(await read(await post(app, '/users/abc', valid, tenant))).toEqual([
      400,
      'Validation failed',
      'params',
      ['id'],
    ]);
    expect(await read(await post(app, '/users/7?page=x', valid, tenant))).toEqual([
      400,
      'Validation failed',
      'query',
      ['page'],
    ]);
    expect(await read(await post(app, '/users/7', valid))).toEqual([400, 'Validation failed', 'headers', ['x-tenant']]);
  });

  it('reports every issue with a nested path and a numeric index', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        contractRoute('POST', '/nested', {
          body: t.Object({ address: t.Object({ zip: t.String() }), list: t.Array(t.Number()) }),
        }),
      );
    });
    const response = await post(app, '/nested', { address: { zip: 5 }, list: [1, 'two'] });
    const body = (await response.json()) as { issues: { path: unknown[]; message: string }[] };

    expect(response.status).toBe(400);
    expect(body.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        ['address', 'zip'],
        ['list', 1],
      ]),
    );
    expect(body.issues.every((issue) => typeof issue.message === 'string' && issue.message.length > 0)).toBe(true);
  });

  it('mixes a TypeBox target and a Standard Schema target in one contract', async () => {
    const seen = probe();
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(
        contractRoute('POST', '/mixed', {
          body: t.Object({ count: t.Number() }),
          query: object('query', ['tag'], seen),
        }),
      );
    });

    expect(await (await post(app, '/mixed?tag=a', { count: 2 })).json()).toEqual({
      input: { body: { count: 2 }, query: { tag: 'a' } },
    });

    const badQuery = await post(app, '/mixed', { count: 2 });
    const badBody = await post(app, '/mixed?tag=a', { count: 'two' });

    expect([badQuery.status, ((await badQuery.json()) as { target: string }).target]).toEqual([400, 'query']);
    expect([badBody.status, ((await badBody.json()) as { target: string }).target]).toEqual([400, 'body']);
  });

  it('validates a form target and reports it as form', async () => {
    const app = await startAdapter((adapter) => {
      adapter.registerRoute(contractRoute('POST', '/form', { form: t.Object({ name: t.String({ minLength: 3 }) }) }));
    });
    const send = (body: string) =>
      app.fetch('/form', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    const ok = await send('name=ada');
    const bad = await send('name=a');

    expect([ok.status, await ok.json()]).toEqual([200, { input: { form: { name: 'ada' } } }]);
    expect([bad.status, ((await bad.json()) as { target: string }).target]).toEqual([400, 'form']);
  });

  it('exposes a working Standard Schema v1 wrapper on the contract', async () => {
    const Context = defineContext({ body: t.Object({ id: t.Numeric(), name: t.String() }) });
    const { '~standard': standard } = Context[ASENA_CONTEXT_CONTRACT].body;

    expect([standard.version, standard.vendor]).toEqual([1, 'typebox']);
    expect(await standard.validate({ id: '7', name: 'ada' })).toEqual({ value: { id: 7, name: 'ada' } });
    expect(await standard.validate({ id: 7, name: 5 })).toEqual({
      issues: expect.arrayContaining([expect.objectContaining({ path: ['name'] })]),
    });
  });

  it('still rejects a schema that is neither TypeBox nor Standard Schema', () => {
    expect(() => defineContext({ body: { type: 'object' } } as never)).toThrow(
      "Context input 'body' must implement Standard Schema v1",
    );
  });

  it('types ctx.input from the TypeBox schemas', () => {
    const RouteContext = defineContext({
      params: t.Object({ id: t.Numeric() }),
      body: t.Object({ name: t.String(), tags: t.Optional(t.Array(t.String())) }),
    });

    type Input = InstanceType<typeof RouteContext>['input'];

    const good: Input = { params: { id: 7 }, body: { name: 'ada' } };
    // @ts-expect-error a decoded numeric param is a number
    const wrongParam: Input = { params: { id: '7' }, body: { name: 'ada' } };
    // @ts-expect-error a body field of the wrong type
    const wrongField: Input = { params: { id: 7 }, body: { name: 1 } };

    expect([good, wrongParam, wrongField]).toHaveLength(3);
  });
});
