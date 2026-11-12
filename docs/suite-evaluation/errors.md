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
- Why it matters to a third-party author: an error handler that recovers (a fallback value, a cached answer) is a
  normal application pattern, and a framework that treats "we are in the error path" as "the status is 5xx" silently
  turns every such recovery into a 500.
- Proposed change: `P1.errors.016`, an `onError` that answers `200` with a body; assert status and body.
- Status: confirmed. Mutation probe M05 (the glue no longer sets `set.status`) changed no conformance outcome; the
  unit test above catches it.

### SE-errors-03 (GAP)

- Observation: the default 404 is pinned by its body only. Mutation probe M01 (the default 404 sent as `text/plain`
  with the same body) changed no conformance outcome: the scenarios parse the body as JSON whatever its content type.
- Evidence: M01 in `docs/suite-evaluation.md` section 7; caught only by `test/unit/static/static.test.ts` ("answers a
  missing file with the JSON 404 ...").
- Why it matters to a third-party author: clients that branch on `content-type` (most HTTP client libraries do before
  parsing) treat a JSON body labelled `text/plain` as text, so an adapter can break them while passing the suite.
- Proposed change: assert `content-type` `application/json` wherever a scenario asserts the default 404 body.
- Status: confirmed.

### SE-errors-04 (DOC, seed C2)

- Observation: the default answers the suite requires are stated nowhere an author reads: the 404 body
  `{"error":"Not Found"}`, the 500 body `{"error":"Internal Server Error"}`, 403 for a middleware's `false`. They are
  asserted across several areas (M02 fails 12 scenarios, M10 two).
- Evidence: the conformance README has no default-answer section (`grep -n "Not Found\|403" README.md` finds nothing);
  M02, M10 in section 7.
- Why it matters to a third-party author: the exact bodies and statuses are learned one red at a time from assertion
  diffs, across several areas, instead of being implemented once from a table.
- Proposed change: a "default answers" table in the README.
- Status: confirmed.

### SE-errors-05 (DOC, seed C3)

- Observation: the logging rules the scenarios enforce - one entry when the adapter answers, matched by
  `meta.status` on the second logger argument, `error` for 5xx and `warn` for 4xx, nothing when the application
  answers, never `console.error` - are not in the README. M03 (no line for a default 500) fails 12 scenarios and M04
  (a `meta.status` different from the answer) 11, so the rules are well pinned, but an author learns them from the
  failures.
- Evidence: M03, M04 in section 7; `SE-exceptions-01` for the debug line.
- Why it matters to a third-party author: about a dozen scenarios fail on a log line that the author has no
  specification for, and the diff (an entries array) does not say which of level, argument position or `meta.status`
  is wrong.
- Proposed change: document the log line's shape in the README's errors section.
- Status: confirmed.

### SE-errors-06 (GAP)

- Observation: no scenario sends a malformed JSON body to a route that has its own middlewares. Elysia's `ParseError`
  fires before any `derive`, so this adapter drives the global and then the route's middlewares from the error hook
  (a guard answers instead of the 400). Under the conformance run alone that branch never executes
  (`lib/pipeline/bridge.ts` lines 180-184 uncovered).
- Evidence: coverage table in section 7; `test/unit/errors/errors.test.ts` ("runs the route middlewares after the
  globals before answering a malformed JSON body").
- Why it matters to a third-party author: in most frameworks body parsing fails before any per-route hook runs, so
  an authentication guard is skipped and an unauthenticated client learns the route exists and gets a 400 instead
  of the 401; nothing in the suite asks the adapter to prevent that.
- Proposed change: a guard route middleware answering 401, a malformed JSON body; expect 401 and the guard to have run.
- Status: confirmed.
