# Area: `validation`

Owner: stage 2 (WP-06, section "contract", `.020`-`.031`); stage 3 (WP-08, section "legacy").

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 22 | 10 | 10 | 2 | 0 |

`P1.validation.001`-`.010` are skipped with `[cap:optional.zodValidator]` (section "legacy", WP-08).

## Contract

### Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| the contract's schemas validate the request | E2 | the route's `{ body, query, params, headers }` take Standard Schema objects; Elysia validates and replaces the context values (B35) | `body` and `form` both go to Elysia's `body`; each schema is handed over in a thin Standard Schema wrapper that delegates to it | - | - |
| `ctx.input` | E2 | the values Elysia validated (`context.body` / `query` / `params` / `headers`) | the handler glue fills core's `ValidatedInput` from them and completes it; before that `input` throws, as core requires | - | - |
| `getBody()` / `getParseBody()` on a contract route | E2 | the same validated values | both read core's `ValidatedInput` first (`body` / `form`), so the handler never sees the raw body the schema stripped | the raw snapshot is taken in the global `derive`, before Elysia validates | - |
| `ContractValidationError(target, issues)` | E2 | Elysia's `ValidationError`: `.type` names the target, `.valueError` is the first raw issue (B35) | the wrapper remembers each failing issue list by its first issue, so the translator in the error glue recovers every issue with its raw path; `body` becomes `form` for a form contract | `.all` runs `validate` a second time and, for an async schema, lists nothing (`test/unit/elysia/validation.test.ts`) | calling the schema's `validate` again to read the issues |
| the contract's body rules | E2 | Elysia's parser (B34) | a `derive` hook on contract routes, after the route's middlewares: 415 for a body schema with a non-JSON media type, including a non-empty body Elysia left unparsed (no content type, or one it does not parse; read from a clone of the request), 415 for a form schema with a non-form media type; a route-local `parse` hook parses `application/*+json`, which Elysia leaves unread; an empty body stays `undefined` | an error thrown in a `parse` hook reaches `onError` as `ParseError` (B34, `validation.test.ts`), so the 415 cannot be raised at the parse stage | - |
| invalid JSON | E2 | `ParseError` (B34) | `HttpException(400)` in the error glue | - | - |
| boot-time checks | E1 | - | `registerRoute` runs core's `assertRouteContract` and `assertContextAdapter(contextClass, 'elysia-adapter')` | - | - |
| a query contract keeps the query's raw strings | red (no scenario) | a Standard Schema `query` switches Elysia to `parseQueryStandardSchema`: a value with `,` is split, `[...]` / `{...}` are JSON-parsed, a repeated key becomes an array (B35) | none: the schema and `getQuery` / `getQueryAll` / `getAllQueries` see that shape | `validation.test.ts` ("a Standard Schema query switches Elysia to a parser ...") | parse the query string with `URLSearchParams` and validate it outside Elysia |
| a body / form contract on a GET or HEAD route | E2 (refusal) | Elysia never validates a body on GET / HEAD (B35) | `registerRoute` rejects such a route, so the application fails at boot | `validation.test.ts` ("a body schema on a GET or HEAD route is never validated") | run the body schema outside Elysia on an empty body |
| the documented validation order body/form -> query -> params -> headers | red | Elysia validates headers -> params -> query -> body (B35) | - | `validation.test.ts` (B35) | validate the contract in the adapter's own order with `prepareContextValidation`, outside Elysia |

### First-failure log

| Scenario id | Failure message as printed (trimmed) | Actual cause in the adapter | Ladder level | Note |
| --- | --- | --- | --- | --- |
| `P1.validation.025` | `path: "/contract/order/x"`, `- "target": "body"` / `+ "target": "headers"` | Elysia's validation order | L1 (the first case fails body and headers together; the reported target names the order) | red |
| `P1.validation.031` | `"middleware",` `- "body",` `"query",` `+ "body",` | the same order | L1 | red, same cause |

Every other contract scenario passed on the first run. The scenario sources and `fixtures/contract.ts` were read
before the implementation (L4) to learn that `ctx instanceof` the route's class is asserted (`.020`) and that the
global middleware must see `input` throw (`.031`).

### Findings

#### SE-validation-01 (ELYSIA-LIMIT)

- Observation: `P1.validation.025` pins body/form -> query -> params -> headers, and `.031` re-asserts body before
  query. The order is documented behaviour: asena.sh states "Targets are validated in the order `body`/`form`,
  `query`, `params`, `headers`. Validation stops at the first target that fails." and "This order is the same on both
  adapters" (`Website/docs/concepts/validation.md:709`, `:747`). Elysia validates headers, params, query, body (B35),
  and running the schemas in the documented order means calling them outside Elysia (E3), so both scenarios stay red.
- Evidence: `test/unit/elysia/validation.test.ts` ("[B35] validates headers -> params -> query -> body");
  `dist/areas/validation/scenarios.js:517` and `:579`; `Website/docs/concepts/validation.md:709`, `:747`.
- Why it matters: the scenarios are right to assert the order. What an adapter author is missing is the statement in
  the references they read: the `RequestContract` doc comments and the conformance README do not mention it, so the
  order is only discovered when two targets fail at once.
- Proposed change: keep both assertions; state the order in `RequestContract.ts` (`RequestSchemas`) and in the
  conformance README's validation section, with a link to the user documentation.
- Status: confirmed.

#### SE-validation-02 (GAP)

- Observation: no scenario sends more than one issue, a numeric index or a dotted key. An adapter that reads Elysia's
  `.all` (dot-joined paths, a second `validate` call) or only `.valueError` (the first issue) would pass `.021`.
- Evidence: `test/unit/contract/contract.test.ts` ("keeps every issue with its raw path").
- Why it matters to a third-party author: form UIs map issues to fields by path; an adapter that reports one issue or
  joins `['list', 0]` into `'list.0'` breaks every client that highlights fields, and the suite stays green.
- Proposed change: extend `.021` with a schema that reports two issues, one at `['list', 0]` and one at `['x.y']`.
- Status: confirmed.

#### SE-validation-03 (GAP)

- Observation: no scenario checks that `getBody()` / `getParseBody()` return the contract's validated output rather
  than the raw body. This adapter's first contract implementation returned the raw body (fields the schema stripped,
  such as `ownerId`, reached the handler) and passed every contract scenario; `P1.validation.010`, the only scenario
  near it, is zod-gated and covers the legacy validator. The user documentation ("What the Handler Sees") promises the
  validated output, and `updateById(id, await ctx.getBody())` is the mass-assignment sink it warns about.
- Evidence: `test/unit/contract/contract.test.ts` ("gives getBody() and getParseBody() the validated output").
- Why it matters to a third-party author: it is a security property: an adapter that hands the raw body lets a client
  set fields the schema strips (owner, role) through any handler that passes `getBody()` on, and nothing in the
  suite fails.
- Proposed change: a contract scenario whose body and form schemas drop a key, asserting that `getBody()` and
  `getParseBody()` equal `ctx.input.body` / `ctx.input.form`.
- Status: confirmed.

#### SE-validation-04 (GAP)

- Observation: the 415 rule is only exercised with media types the framework parses. A body with no content type, or
  with a media type the framework leaves unread (`application/xml`), passed this adapter's first implementation as an
  absent body: the schema validated `undefined` and a pass-through schema answered 200.
- Evidence: `test/unit/contract/contract.test.ts` ("answers 415 for a non-empty body Elysia left unparsed").
- Why it matters to a third-party author: a client that forgets the content type gets a 200 for a body the handler
  never saw, so the request is silently ignored instead of rejected; frameworks differ in which types they parse, so
  every adapter has its own unparsed set.
- Proposed change: extend the contract body-rule scenario with an untyped body and an `application/xml` body, both
  expecting 415.
- Status: confirmed.

#### SE-validation-05 (ELYSIA-LIMIT)

- Observation: a route with a `query` contract hands Elysia a Standard Schema, and Elysia then parses the query with
  `parseQueryStandardSchema` instead of `parseQueryFromURL`. A value containing `,` becomes an array, a value shaped
  `[...]` or `{...}` is JSON-parsed, and a repeated key becomes an array. A schema requiring `q` to be a string
  answers 400 for `?q=a,b` and `?q=[1]`, where the hono reference validates the raw strings and answers 200; with a
  pass-through schema `getQuery('q')` is `'b'`, `getQueryAll('q')` is `['a', 'b']` and `getAllQueries()` is
  `{ q: ['a', 'b'] }` instead of `'a,b'` / `['a,b']`. On these routes, and only on them, repeated keys are kept
  (SE-context-02 holds for routes without a query contract). Recovering the raw strings means parsing the URL
  outside Elysia (E3). No scenario sends a comma or a JSON-looking query value, so the run stays green.
- Evidence: `test/unit/elysia/validation.test.ts` ("[B35] a Standard Schema query switches Elysia to a parser ...");
  `test/unit/contract/contract.test.ts` ("on a route with a query contract, reads the query as Elysia's Standard
  Schema parser shaped it"); `node_modules/elysia/dist/compose.mjs:968`, `parse-query.mjs:42-90`.
- Why it matters to a third-party author: a search box value with a comma, or a filter written as `[...]`, answers
  400 on one adapter and 200 on another, and adding a `query` contract to a route changes what `getQuery()` returns
  there.
- Proposed change: a contract scenario with `?q=a,b` and `?q=[1]` against a string schema, and `getQuery` on that
  route.
- Status: confirmed.

#### SE-validation-06 (ELYSIA-LIMIT, GAP)

- Observation: Elysia only emits body validation when the method may carry a body, so a `body` or `form` contract on a
  GET or HEAD route is never run and `ctx.input.body` is `undefined` even for a required schema. Core and the hono
  reference validate the empty body as `undefined` and answer 400 for a required schema. The schema cannot be run
  outside Elysia (E3), so the adapter refuses the route: `registerRoute` throws an error naming the route, next to
  core's `assertRouteContract`, and the application fails at boot. No scenario declares a body contract on a GET
  route.
- Evidence: `test/unit/elysia/validation.test.ts` ("[B35] a body schema on a GET or HEAD route is never
  validated"); `test/unit/contract/contract.test.ts` ("rejects at registration a GET or HEAD route that declares a
  body or form contract"); `node_modules/elysia/dist/compose.mjs:262`.
- Why it matters to a third-party author: a framework that skips body validation on GET makes a required schema a
  no-op without an error, so a handler trusts `ctx.input.body` that was never checked; the adapter has to notice and
  refuse the route itself.
- Proposed change: a contract scenario with a required body schema on a GET route, expecting the 400 core's rule
  gives; the contract doc comments could also say whether a body contract on GET is allowed at all.
- Status: confirmed.

## Legacy

The suite skips this section's scenarios (`P1.validation.001`-`.010`, `optional.zodValidator: false`); the ledger is
unchanged (10 `skip`). Coverage is this repo's unit tests, mapped id by id in `capabilities-off.md`.

### Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| validate the five targets, `validatorCache` on | E1 | the resolved TypeBox schemas go into the route's `{ body, query, params, headers }` (`json` / `form` -> `body`, `param` -> `params`, `header` -> `headers`); Elysia validates, strips unknown properties, applies defaults, coerces query / params / headers and replaces the context values (B35) | factories resolved once in `prepareLegacyValidator`, at start | - | - |
| the validated body reaches `getBody` / `getParseBody`, `validatorCache` on | E2 | the route-local `beforeHandle` runs after Elysia validated (B21) | it copies `context.body` into core's `ValidatedInput` (`body` for `json`, `form` for `form`), which both getters read first | the wrapper's raw snapshot is taken in the global `derive`, before validation | - |
| `validatorCache: false` | E2 | Elysia's exported `getSchemaValidator` (`elysia/schema`'s `applySchemaDefaults`, `cloneSchemaInput`, `getSchemaProperties`, `hasElysiaMeta`, `hasType`; `elysia/parse-query`'s `parseQueryFromURL`) | a route `derive` after the route's middlewares resolves each factory per request and runs Elysia's own steps in Elysia's target order (headers, params, query, body): defaults, `Clean`, `Check`, `Decode`, with the per-target options a route passes (query: `ArrayQuery` / `ObjectString` coercions and a query re-parsed with the array / object keys of the coerced schema; params and headers: `ArrayString` / `ObjectString`, headers with `additionalProperties`; body: root `Numeric` / `BooleanString`, or the form-data coercions for a `t.File` schema); a `TransformDecodeError` is unwrapped as Elysia's route does; a failure throws Elysia's `ValidationError`; the validated body replaces `context.body` and fills `ValidatedInput` | a route schema is compiled once per route, so a schema chosen per request cannot be handed to Elysia (`legacy.test.ts` "validatorCache: false resolves the schema on every request ..."). Elysia's coercion lists are not exported, so the adapter rebuilds the same four lists from `t` | TypeBox `Value.Check` / `TypeCompiler` directly |
| a coercing `param` schema (`t.Numeric`, `t.Number`, ...) | E2 | a route-local `transform` (runs before validation) | cached: it replaces `context.params` with a plain copy; per request: the derive validates a copy | Elysia 1.4.32 on Bun 1.4.4 answers 500 (`TypeError: ... unconfigurable property`) because the default step redefines a property of Bun's params object (`typebox.test.ts` "a coercing params schema answers 500 on Bun ...", `SE-validation-09`) | - |
| an invalid nested `ObjectString` / `ArrayString` value | E2 | Elysia rethrows the nested `ValidationError` with `type: 'property'`, which names no target | the translator resolves the target: per request from the target the derive was decoding; cached by re-running the route's schemas, in Elysia's order, over the raw snapshot and taking the first that fails | Elysia's error carries no route target (`legacy.test.ts` "decodes a JSON object query property ...") | - |
| the adapter's `ValidationError` | E2 | Elysia's `ValidationError` (`.type`, `.all`, B35) | the route's own translator in the error glue maps `.type` to the Asena target and builds a core `HttpException(400)` with the `VALIDATION_ERROR` brand, `issues` from `.all` and `cause` = Elysia's error; it travels the normal error path, so `onError` / `@Catch(HttpException)` see it and the default answer is `{ error: 'Validation failed', target, issues }` | Elysia's own answer is 422 with its own body (`typebox.test.ts`) | - |
| `json` and `form` on one route | E2 (refusal) | Elysia validates one body schema per route | the start fails, naming the route | - | pick the schema per media type and validate outside Elysia |
| a `json` / `form` validator on GET / HEAD | E2 (refusal) | Elysia never validates a body on GET / HEAD (B35, `SE-validation-06`) | the start fails, naming the route, as for a contract | - | validate an empty body outside Elysia |

### Decisions pinned by tests (`test/unit/validation/legacy.test.ts`)

- `getQuery` / `getParam` / `headers` keep the raw strings after a coercing schema (`t.Numeric` query, `t.Numeric` /
  `t.Number` param, `t.Numeric` header); only the body getters answer the validated value (the shape
  `P1.validation.003` expects of the zod reference).
- Both cache modes accept the same requests: an array query property takes `?tags=a`, `?tags=a&tags=b` and
  `?tags=a,b`; an object query property takes a JSON object. The issues of an invalid nested value are relative to
  that property (Elysia validates the nested schema on its own), under the property's target.
- Unknown body properties are stripped and defaults applied in both cache modes (Elysia's `normalize` default).
- A `json` validator validates whatever body Elysia parsed, whatever its media type: a urlencoded `name=ada` passes a
  `json` schema (`typebox.test.ts`: the route schema does the same). The legacy contract states no media-type rule.
- `issues[].path` is the JSON pointer of `.all` split into segments: `~1` / `~0` are undone and an all-digit segment
  becomes a number, so an object key `"0"` reads as the index `0` (the pointer cannot tell them apart).
  `issues[].code` is TypeBox's numeric `ValueErrorType`, as a string (`"54"` for "Expected string"): the readable
  enum lives in `@sinclair/typebox`, which the adapter does not import.
- A factory that returns nothing is skipped with a warning naming the route and target; a factory that throws fails
  the start (cached) or answers 500 (per request); a value that is not a TypeBox schema (no `TypeBox.Kind`) is refused
  the same way. Standard Schema objects (zod, Valibot) are refused although Elysia would accept them in a route
  schema: the dialect is TypeBox (Q3), and accepting them would quietly reopen `optional.zodValidator`.

### Findings

#### SE-validation-07 (GAP, DOC)

- Observation: with `optional.zodValidator: false`, 15 scenarios are skipped, but only `.008` and two assertions
  are about zod. The legacy validator contract (each target 400, `onError` shape, `@Catch(HttpException)`, order
  before the handler, `validatorCache`, `getBody`, `createWebTest`) goes unverified for any adapter whose dialect is
  not zod, and the run does not say so.
- Evidence: `capabilities-off.md` (id-by-id table); the zod fixtures under `src/areas/*/fixtures/zod.ts` define the
  schemas the scenarios need; README line 140.
- Why it matters: a third-party author reads the flag as "zod support" and turns it off with a clear conscience.
- Proposed change: a dialect-neutral descriptor member that hands the suite the fixture schemas in the adapter's
  dialect (`capabilities-off.md`, "Proposal").
- Status: confirmed.

#### SE-validation-08 (OVERSPEC)

- Observation: `P1.errors.042` asserts `details.fieldErrors` (zod's `flattenError`) in the default 400 body, and
  `P1.validation.006` asserts `cause instanceof ZodError`; `P1.validation.008` exercises `@hono/zod-validator`'s
  `{ schema, hook }` form. Neither the contract (`ValidationErrorLike.cause` is documented as "the underlying
  validator error, untyped") nor the README fixes the envelope or a hook form.
- Evidence: `src/areas/errors/scenarios.ts` (`P1.errors.042`), `src/areas/validation/scenarios.ts` (`.006`, `.008`);
  `@asenajs/asena/adapter` `ValidationError.d.ts`. Plan C4.
- Why it matters: even a dialect-neutral rewrite would fail every non-zod adapter on these assertions.
- Proposed change: assert `error`, `target` and a non-empty `issues` list in `errors.042`, as core's
  `ContractValidationError` envelope; assert `cause !== undefined` in `.006`; keep `.008` behind the zod flag.
- Status: hypothesis (judged from the sources; the scenarios never ran against this adapter).

#### SE-validation-09 (ELYSIA-LIMIT)

- Observation: on Bun, a plain Elysia route with a coercing params schema (`t.Object({ id: t.Numeric() })`) answers
  500 on every request, valid or not: the default step redefines a property of Bun's params object, which is not
  configurable.
- Evidence: `test/unit/elysia/typebox.test.ts` "a coercing params schema answers 500 on Bun ..." and "a route-local
  transform that copies params ..." (Elysia 1.4.32, Bun 1.4.4).
- Why it matters: an adapter that hands `param` schemas to Elysia as they are fails every numeric path parameter, and
  only a test with a coercing param schema shows it.
- Proposed change: none in the suite; the adapter copies params in a route-local `transform`. Report upstream.
- Status: confirmed.

## Shared-file edits

- `test/unit/lifecycle/seams.test.ts` (outside WP-08's file list): its two "not implemented (WP-08)" expectations
  are dropped, because the legacy validator seam is filled and no longer throws.
- `lib/validation/contract.ts` (WP-06's file): its local `ElysiaTarget` type and `InputTarget` map are removed and
  imported from `lib/validation/targets.ts`, so the contract and legacy dialects share one mapping. No behaviour
  change.
- `lib/validation/targets.ts` (new, outside WP-08's file list): holds `ElysiaTarget`, the `InputTarget` -> Elysia
  target map and Elysia's validation order, used by both `contract.ts` and `legacy.ts`.
