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
- Proposed change: extend `.021` with a schema that reports two issues, one at `['list', 0]` and one at `['x.y']`.
- Status: confirmed.

#### SE-validation-03 (GAP)

- Observation: no scenario checks that `getBody()` / `getParseBody()` return the contract's validated output rather
  than the raw body. This adapter's first contract implementation returned the raw body (fields the schema stripped,
  such as `ownerId`, reached the handler) and passed every contract scenario; `P1.validation.010`, the only scenario
  near it, is zod-gated and covers the legacy validator. The user documentation ("What the Handler Sees") promises the
  validated output, and `updateById(id, await ctx.getBody())` is the mass-assignment sink it warns about.
- Evidence: `test/unit/contract/contract.test.ts` ("gives getBody() and getParseBody() the validated output").
- Proposed change: a contract scenario whose body and form schemas drop a key, asserting that `getBody()` and
  `getParseBody()` equal `ctx.input.body` / `ctx.input.form`.
- Status: confirmed.

#### SE-validation-04 (GAP)

- Observation: the 415 rule is only exercised with media types the framework parses. A body with no content type, or
  with a media type the framework leaves unread (`application/xml`), passed this adapter's first implementation as an
  absent body: the schema validated `undefined` and a pass-through schema answered 200.
- Evidence: `test/unit/contract/contract.test.ts` ("answers 415 for a non-empty body Elysia left unparsed").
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
- Proposed change: a contract scenario with a required body schema on a GET route, expecting the 400 core's rule
  gives; the contract doc comments could also say whether a body contract on GET is allowed at all.
- Status: confirmed.

## Legacy

Filled by WP-08 (stage 3).
