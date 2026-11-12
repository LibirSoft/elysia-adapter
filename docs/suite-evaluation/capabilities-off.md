# Capabilities turned off

## `optional.zodValidator: false`

Reason: the legacy validator dialect of this adapter is TypeBox (Elysia's `t`), plan Q3.

Skipped ids, measured in the first run (all titles carry `[cap:optional.zodValidator]`):
`P1.validation.001`-`.010`, `P1.smoke.002`, `P1.errors.042`, `P1.exceptions.014`, `P1.middleware.010`,
`P1.harness.011`.

The flag gates more than the dialect. Of the 15 skipped scenarios, only `.008` (a `{ schema, hook }` object) and the
`details.fieldErrors` / `cause instanceof ZodError` assertions of `.006` and `errors.042` are zod-specific. The other
behaviours belong to the legacy validator contract every adapter implements, whatever its `VS` type parameter is, and
go untested for an adapter with another dialect.

Unit tests: `test/unit/validation/legacy.test.ts` (L, adapter over a listening Elysia app; every test in its first
`describe` runs twice, with `validatorCache` on and off) and `test/unit/validation/legacy-app.test.ts` (A, a full
application booted through `createTestApp` / `createWebTest` over a unix socket).

| Skipped id | Contract surface left untested by the suite | Unit test of this repo that covers it |
| --- | --- | --- |
| `P1.validation.001` | the `json` target rejects invalid bodies with 400 and hands a valid one to the handler | L "rejects an invalid json body with 400 and hands a valid one to the handler" |
| `P1.validation.002` | the `param` target | L "rejects a non-UUID path parameter with 400 and passes a UUID" |
| `P1.validation.003` | the `query` target with a coercing schema; `getQuery` keeps the raw string | L "rejects a non-numeric query with 400; getQuery still answers the raw string after the coercing schema" |
| `P1.validation.004` | the `form` target | L "rejects a form body without the field with 400; getParseBody answers the validated form" |
| `P1.validation.005` | the `header` target | L "rejects a missing or short header with 400 and passes a valid one" |
| `P1.validation.006` | `onError` receives a validation error that is an `HttpException` with status 400, the Asena `target`, `issues` and `cause`, for each of the five targets | L "hands onError an HttpException with status 400, the Asena target, issues and the Elysia error as cause"; issue paths in L "turns issue paths into segments ..." |
| `P1.validation.007` | a route inherited from an undecorated base class keeps its validator | A "keeps the validator of a route inherited from an undecorated base class" |
| `P1.validation.008` | a schema-with-hook whose hook answers | not applicable: zod-specific (the `{ schema, hook }` form of `@hono/zod-validator`); the TypeBox dialect has no hook form (plan Q5, no extras), and a non-TypeBox value fails the start: L "refuses a schema that is not a TypeBox schema ..." |
| `P1.validation.009` | `validatorCache: true` answers repeated requests the same way, builds the schema once and runs the handler once per valid request | L "validatorCache: true builds each schema once, at start" (factory once, handler 3 times); the opposite in L "validatorCache: false resolves the schema on every request ..." |
| `P1.validation.010` | the parsed body reaches the handler through `getBody` (transforms and defaults applied, unknown keys dropped) | L "gives getBody the validated body: unknown properties stripped, defaults and transforms applied" (a `t.Transform` trims `'  ada  '` to `'ada'`, both cache modes) |
| `P1.smoke.002` | a route middleware runs and the legacy validator rejects a bad body with 400 | A "runs a route middleware and rejects a bad body with 400" |
| `P1.errors.042` | without `onError` a legacy failure answers 400 with a JSON validation envelope naming the target | L "answers 400 with the validation envelope when no onError is registered" (then a valid request answers 201 with the handler run once; the envelope is `{ error, target, issues }`, as core's contract error; the scenario's `details.fieldErrors` is zod's `flattenError` shape) |
| `P1.exceptions.014` | a legacy failure reaches `@Catch(HttpException)`, not `@Catch(Error)` | A "a failure reaches @Catch(HttpException), not @Catch(Error)" |
| `P1.middleware.010` | order: global -> controller -> route -> legacy validator -> handler, and no handler on a failure | A "runs global -> controller -> route middlewares, then the validator, then the handler"; L "runs the route middlewares before the validator, and not the handler on a failure" |
| `P1.harness.011` | `createWebTest` registers the route validators for real | A "createWebTest registers the route validators for real" |

Does the suite's output tell the author the legacy path went untested? Partly. Each of the 15 is reported as
`skip` with `[cap:optional.zodValidator]` in its title, and the README's flags table lists the ids. Nothing says
that most of them are not about zod: the flag's name and the README ("Add `zod` only if your adapter supports zod
schemas as its legacy validator dialect") read as "these scenarios are about zod", so an author with a TypeBox,
Valibot or ArkType dialect learns neither that the middleware-before-validator order, `@Catch(HttpException)` routing,
the `createWebTest` validator registration and the default 400 are now unverified, nor that they must cover them
themselves. The run prints the same skip line as for an unsupported optional feature.

Measured at the end of stage 8: the conformance run alone executes 19.67 % of the lines of
`lib/validation/legacy.ts` (10 % of its functions) and 58.54 % of `lib/errors.ts` (the adapter's `ValidationError`
constructor never runs), against 99.45 % and 100 % with this repo's unit tests added
(`bun test test/conformance.test.ts --coverage` versus `bun test --coverage`).

Answer to C5 (an adapter with another dialect gets its legacy path untested): confirmed. This adapter is that case;
the tables above are what it had to write to close the gap, and they are only as good as its own reading of the
skipped scenarios.

Proposal: make the legacy scenarios dialect-neutral. The descriptor gains an optional member, for example
`legacyValidator: { schemas: { userJson, uuidParam, numericQuery, titleForm, apiKeyHeader, ... }, isCause(error) }`,
that hands the suite schemas in the adapter's own dialect for the fixed shapes the scenarios use (the zod fixtures
define them today), plus a predicate for `cause`. The scenarios then run for every adapter that declares the member;
`optional.zodValidator` shrinks to the genuinely zod-specific `.008` and the `details.fieldErrors` assertions, and
an adapter without a legacy dialect at all declares neither. Until then, the README could say plainly which skipped
scenarios cover dialect-neutral behaviour.
