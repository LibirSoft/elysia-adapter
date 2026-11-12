import { afterEach, describe, expect, it } from 'bun:test';
import { Elysia, getSchemaValidator, t, ValidationError } from 'elysia';
import { applySchemaDefaults, cloneSchemaInput, type ElysiaTypeCheck } from 'elysia/schema';
import { listen, stopAll, urlOf } from './helpers';

afterEach(stopAll);

const post = (body: unknown, contentType = 'application/json'): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': contentType },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

describe('Elysia 1.4.32 with TypeBox route schemas', () => {
  it('[B35] a body t.Object strips unknown properties, applies defaults and fails with 422 VALIDATION', async () => {
    const errors: unknown[] = [];
    const app = listen(
      new Elysia()
        .onError(({ error }) => {
          errors.push(error);
        })
        .post('/b', ({ body }) => body, {
          body: t.Object({ name: t.String({ minLength: 1 }), role: t.String({ default: 'member' }) }),
        }),
    );

    const ok = await fetch(urlOf(app, '/b'), post({ name: 'ada', extra: 1 }));

    expect(await ok.json()).toEqual({ name: 'ada', role: 'member' });

    const bad = await fetch(urlOf(app, '/b'), post({ name: '' }));

    expect(bad.status).toBe(422);
    expect(errors[0]).toBeInstanceOf(ValidationError);
    expect((errors[0] as ValidationError).type).toBe('body');
  });

  it('[B35] ValidationError.all gives JSON-pointer paths (~1 for a slash) and a numeric TypeBox error type', async () => {
    const validator = getSchemaValidator(t.Object({ tags: t.Array(t.Number()), 'a/b': t.String() }));
    const error = new ValidationError('body', validator as never, { tags: [1, 'x'], 'a/b': 3 });

    expect(error.all.map(({ path, type }) => [path, typeof type])).toEqual([
      ['/tags/1', 'number'],
      ['/a~1b', 'number'],
    ]);
  });

  it('a body schema validates whatever the parser produced, also a urlencoded body', async () => {
    const app = listen(new Elysia().post('/b', ({ body }) => body, { body: t.Object({ name: t.String() }) }));
    const response = await fetch(urlOf(app, '/b'), post('name=ada', 'application/x-www-form-urlencoded'));

    expect([response.status, await response.json()]).toEqual([200, { name: 'ada' }]);
  });

  it('a coercing params schema answers 500 on Bun: the default step cannot redefine a property of Bun params', async () => {
    const errors: unknown[] = [];
    const app = listen(
      new Elysia()
        .onError(({ error }) => {
          errors.push(error);
        })
        .get('/n/:id', ({ params }) => params, { params: t.Object({ id: t.Numeric() }) }),
    );

    expect((await fetch(urlOf(app, '/n/5'))).status).toBe(500);
    expect(errors[0]).toBeInstanceOf(TypeError);
    expect(String(errors[0])).toContain('unconfigurable property');
  });

  it('a route-local transform that copies params into a plain object lets the coercing params schema run', async () => {
    const app = listen(
      new Elysia().get('/n/:id', ({ params }) => params, {
        params: t.Object({ id: t.Numeric() }),
        transform: (context) => {
          context.params = { ...context.params };
        },
      }),
    );
    const ok = await fetch(urlOf(app, '/n/5'));

    expect([ok.status, await ok.json()]).toEqual([200, { id: 5 }]);
    expect((await fetch(urlOf(app, '/n/abc'))).status).toBe(422);
  });

  it('a TypeBox schema carries the registered TypeBox.Kind symbol', () => {
    expect(Symbol.for('TypeBox.Kind') in t.Object({})).toBe(true);
  });
});

describe('Elysia 1.4.32 getSchemaValidator outside a route', () => {
  it('rejects unknown properties until Clean strips them, and leaves defaults to applySchemaDefaults', () => {
    const schema = t.Object({ name: t.String(), role: t.String({ default: 'member' }) });
    const validator: ElysiaTypeCheck<typeof schema> = getSchemaValidator(schema, { dynamic: true, normalize: true });
    const input = { name: 'ada', extra: 1 };

    expect(validator.Check(input)).toBe(false);

    const cleaned = validator.Clean?.(applySchemaDefaults(validator, cloneSchemaInput(input)));

    expect(validator.Check(cleaned)).toBe(true);
    expect(cleaned).toEqual({ name: 'ada', role: 'member' });
  });

  it('coerce: true turns t.Number into a numeric string decoder, as a route does for query values', () => {
    const schema = t.Object({ page: t.Number() });
    const validator: ElysiaTypeCheck<typeof schema> = getSchemaValidator(schema, { dynamic: true, coerce: true });

    expect(validator.Check({ page: 'abc' })).toBe(false);
    expect(validator.Check({ page: '2' })).toBe(true);
    expect(validator.Decode({ page: '2' })).toEqual({ page: 2 });
  });
});
