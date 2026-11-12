# Area: `errors`

Owner: stage 2 (WP-05; `.041` in WP-06).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 16 | 15 | 1 | 0 | 0 |

`P1.errors.042` is skipped with `[cap:optional.zodValidator]`.

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| a thrown value reaches the application's `onError` | E2 | `app.onError`: every non-nullish thrown value arrives unchanged, from a handler and from `derive` (B7) | the hook awaits the Asena `ErrorHandler` and answers with its `Response`; anything else is a decline | the hook must never return nothing (B9) or throw (B42) | - |
| the answer keeps its status | E2 | the returned `Response` is merged with `set` (B24, B25) | `set.status = response.status` before returning | a 200 `Response` from `onError` becomes 500 (B24, `test/unit/elysia/lifecycle.test.ts`) | - |
| a thrown `null` / `undefined` | E2 | - | the glue that called user code wraps a nullish throw in a carrier error; the hook unwraps it | Elysia crashes on `error.code` (B7, B42, `test/unit/elysia/errors.test.ts`) | - |
| invalid JSON | E2 | Elysia's `ParseError` (`code 'PARSE'`, B34) | translated to `HttpException(400)`; the global middlewares, then the matched route's controller and route middlewares, are driven around it in the error hook, because the parse fails before any `derive` runs; a middleware that short-circuits (a guard) answers instead of the 400 | `ParseError` is not an `HttpException`; the parse precedes every `derive` hook (B34) | - |
| `NotFoundError` thrown on a matched route (a static miss) | E2 | Elysia's `NotFoundError` reaches `onError` after `derive` ran | answered by the application's `NotFoundHandler` (route pattern kept), without driving the global middlewares a second time; their frames unwind as for any error | `NotFoundError` is not an `HttpException`, so the default would be 500 | - |
| adapter default | E2 | - | `HttpException` (and anything `isHttpException` recognises) answers its own `getResponse()`; everything else `500 {"error":"Internal Server Error"}` | - | - |
| one log line when the adapter answers | E2 | - | `logger.error` (5xx) or `logger.warn` (4xx) with `{ status, error, handlerError? }`; nothing when the application answers (core logs a `@Catch` answer at debug) | - | - |
| headers staged before the throw | E1 | `set.headers` merged into the error answer (B25) | none | - | - |

Decided and pinned in `test/unit/errors/errors.test.ts`: a thrown `Response` or `status(...)` value reaches the
handler unchanged and, declined, gets the adapter default 500 (Elysia would otherwise send a thrown `Response` as
the answer, B7); Elysia's own errors other than `ParseError` (for example `InvalidCookieSignature`) get the adapter
default 500.

## First-failure log

| Scenario id | Failure message as printed (trimmed) | Actual cause in the adapter | Ladder level | Note |
| --- | --- | --- | --- | --- |
| `P1.errors.011` (and every scenario whose handler answers) | `Expected: 503` / `Received: 500` | the glue called `logger.debug` after the handler answered; `debug` is optional on `ServerLogger` and the suite's capturing logger has none, so the call threw inside the hook and the adapter default answered | L1 plus a debug print in the glue | the failure message names neither the throw nor the logger |

## Findings

### SE-errors-01 (MESSAGE)

- Observation: when the adapter's own glue throws while answering (here: an optional logger method called without a
  guard), every affected scenario reports only `Expected: 503 / Received: 500`. Nothing in the output points at the
  adapter's exception.
- Evidence: the first run of WP-05 (see the first-failure log).
- Why it matters: a third-party author cannot tell "my glue crashed" from "my glue ignored the handler".
- Proposed change: the error scenarios could print the adapter's log entries (they already capture them) when a
  status assertion fails.
- Status: confirmed.

### SE-errors-02 (GAP)

- Observation: no scenario's error handler answers with status 200 (seed C8). An adapter that lets Elysia rewrite the
  answer to 500 (B24) passes every errors scenario, because every fixture answers with a non-200 status.
- Evidence: `test/unit/errors/errors.test.ts` ("keeps a 200 the error handler answers with (B24)").
- Proposed change: `P1.errors.016`, an `onError` that answers `200` with a body; assert status and body.
- Status: confirmed by reading the fixtures; the mutation probe M05 in WP-14 measures it.
