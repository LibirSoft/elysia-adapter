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
| `ContractValidationError(target, issues)` | E2 | Elysia's `ValidationError`: `.type` names the target, `.valueError` is the first raw issue (B35) | the wrapper remembers each failing issue list by its first issue, so the translator in the error glue recovers every issue with its raw path; `body` becomes `form` for a form contract | `.all` runs `validate` a second time and, for an async schema, lists nothing (`test/unit/elysia/validation.test.ts`) | calling the schema's `validate` again to read the issues |
| the contract's body rules | E2 | Elysia's parser (B34) | a `derive` hook on contract routes, after the route's middlewares: 415 for a body schema with a non-JSON media type, 415 for a form schema with a non-form media type; a route-local `parse` hook parses `application/*+json`, which Elysia leaves unread; an empty body stays `undefined` | an error thrown in a `parse` hook reaches `onError` as `ParseError` (B34, `validation.test.ts`), so the 415 cannot be raised at the parse stage | - |
| invalid JSON | E2 | `ParseError` (B34) | `HttpException(400)` in the error glue | - | - |
| boot-time checks | E1 | - | `registerRoute` runs core's `assertRouteContract` and `assertContextAdapter(contextClass, 'elysia-adapter')` | - | - |
| the validation order body -> query -> params -> headers | red | Elysia validates headers -> params -> query -> body (B35) | - | `validation.test.ts` (B35) | validate the contract in the adapter's own order with `prepareContextValidation`, outside Elysia |

### First-failure log

| Scenario id | Failure message as printed (trimmed) | Actual cause in the adapter | Ladder level | Note |
| --- | --- | --- | --- | --- |
| `P1.validation.025` | `path: "/contract/order/x"`, `- "target": "body"` / `+ "target": "headers"` | Elysia's validation order | L1 (the first case fails body and headers together; the reported target names the order) | red |
| `P1.validation.031` | `"middleware",` `- "body",` `"query",` `+ "body",` | the same order | L1 | red, same cause |

Every other contract scenario passed on the first run. The scenario sources and `fixtures/contract.ts` were read
before the implementation (L4) to learn that `ctx instanceof` the route's class is asserted (`.020`) and that the
global middleware must see `input` throw (`.031`).

### Findings

#### SE-validation-01 (OVERSPEC)

- Observation: `P1.validation.025` pins body -> query -> params -> headers, and `.031` re-asserts body before query.
  Only core's `prepareContextValidation` fixes that order; the `RequestContract` doc comments and the README do not
  state it. A framework that validates in its own order (Elysia: headers, params, query, body) can satisfy every
  other contract rule and still fail both.
- Evidence: `test/unit/elysia/validation.test.ts` ("[B35] validates headers -> params -> query -> body");
  `dist/areas/validation/scenarios.js:517` and `:579`.
- Why it matters: the order is only observable when two targets fail at once, which the contract describes nowhere.
- Proposed change: either document the order in `RequestContract.ts` (then this becomes ELYSIA-LIMIT), or reduce
  `.025` to "the reported target is one of the failing targets" and drop the order from `.031`.
- Status: confirmed.

#### SE-validation-02 (GAP)

- Observation: no scenario sends more than one issue, a numeric index or a dotted key. An adapter that reads Elysia's
  `.all` (dot-joined paths, a second `validate` call) or only `.valueError` (the first issue) would pass `.021`.
- Evidence: `test/unit/contract/contract.test.ts` ("keeps every issue with its raw path").
- Proposed change: extend `.021` with a schema that reports two issues, one at `['list', 0]` and one at `['x.y']`.
- Status: confirmed.

## Legacy

Filled by WP-08 (stage 3).
