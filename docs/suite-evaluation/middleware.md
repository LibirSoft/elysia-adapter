# Area: `middleware`

Owner: stage 2 (WP-04; `.014` needs the context contract of WP-06).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 12 | 11 | 1 | 0 | 0 |

`.014` (global -> controller -> route -> contract -> handler) passes since WP-06: the middlewares are `derive`
hooks, and Elysia validates after `derive` (B21).

`P1.middleware.010` is skipped with `[cap:optional.zodValidator]`.

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| the middleware onion (`next()`) | E2 | one `derive` hook per middleware: global ones `as: 'global'` on the root, controller and route ones on the route's own plugin instance (B21, B41) | the bridge of plan Appendix E: a middleware that called `next()` leaves a frame; `onAfterHandle` unwinds the frames innermost first with the handler's `Response` | Elysia has no `next()` | - |
| `false` / `Response` short-circuit | E2 | `status(code, response)` returned from `derive` (B22) | `false` becomes the adapter's 403; outer frames are unwound first so they see the answer after `next()` | `test/unit/elysia/lifecycle-bridge.test.ts` (B22) | - |
| code after `next()` changes the response | E2 | `onAfterHandle` returning a value replaces the response (B21) | `context.res` is the handler's `Response`; a returned `Response` replaces it; a handler that returned no `Response` is shown as an empty placeholder whose headers are moved to `set.headers`; before `next()` `context.res` is another empty placeholder whose headers are moved to `set.headers` when the onion unwinds; `Set-Cookie` is staged as an array from `getSetCookie()` and `Vary` tokens are merged (SE-middleware-06) | `lifecycle-bridge.test.ts` | - |
| global include / exclude patterns | E2 | `context.path` in the root `derive` | `shouldApplyMiddleware` from `@asenajs/asena/utils` per request | - | - |
| global middlewares on unmatched paths | E2 | Elysia's `onError` with `NOT_FOUND` (B23) | the error glue drives the same entry hooks before the 404, then unwinds | no `derive` runs for an unmatched request (B23) | - |
| every middleware on a malformed JSON body | E2 | Elysia's `onError` with `PARSE` (B34) | the error glue drives the global middlewares, then the controller and route middlewares kept on the route's table entry, before the 400, then unwinds | the parse precedes every `derive` hook (B34) | - |
| `next()` inside `AsyncLocalStorage.run` | E2 | - | `AsyncLocalStorage.snapshot()` taken in `next()`, the handler and inner middlewares run inside it | Elysia calls the handler outside the middleware's `run` (B40, `lifecycle-bridge.test.ts`) | - |
| a frame never outlives its request | E2 | `onAfterResponse` (B22, B23) | releases every frame still waiting | - | - |
| `override: true` | E2 | - | the middleware receives Elysia's own context instead of the wrapper (the meaning the hono adapter gives it, L5) | - | - |

## First-failure log

No scenario failed after the bridge was in: `.001`-`.003`, `.011`, `.012`, `.020`-`.022` and `.030` passed on the
first run. `.014` fails on `Expected: 400` / `Received: 200` (L1): the route has a context contract and nothing
validates it yet (WP-06).

`override: true` has no scenario (seed C11); its meaning was taken from
`hono-adapter/lib/utils/middlewareParser.ts` (L5) and is pinned by `test/unit/pipeline/bridge.test.ts`.

## Findings

### SE-middleware-01 (GAP)

- Observation: no scenario checks what a middleware that neither calls `next()` nor returns `false` or a `Response`
  gets. This adapter answers through the error path (500, logged); a bridge that simply continued would also pass
  every scenario.
- Evidence: `test/unit/pipeline/bridge.test.ts` ("answers through the error path when a middleware neither calls
  next() nor answers").
- Why it matters: on an onion that is not native (Elysia, any lifecycle-hook framework) this is the exit path most
  likely to hang or to run the handler anyway.
- Proposed change: `P1.middleware.023`, a middleware that returns `undefined` without `next()`; assert that the
  handler did not run and that the request is answered within a timeout.
- Status: confirmed (no scenario exists).

### SE-middleware-02 (GAP)

- Observation: `BaseMiddleware.override` (an `@Override` middleware) is not exercised (seed C11).
- Evidence: `test/unit/pipeline/bridge.test.ts` ("hands an override middleware Elysia's own context").
- Why it matters to a third-party author: the meaning of `override` is found only in a first-party adapter's source
  (L5 here), so two adapters can give it different meanings and an `@Override` middleware written for one breaks on
  the other.
- Proposed change: a scenario that registers an `@Override` middleware and checks that it receives something other
  than the `AsenaContext` wrapper, or a README line saying the meaning is adapter-defined.
- Status: confirmed.

### SE-middleware-03 (GAP, DOC)

- Observation: what `ctx.res` is before `next()` is unstated and unexercised. This adapter hands a placeholder
  `Response` whose headers are staged into the answer; the code that moves them (`lib/pipeline/bridge.ts` lines 80-83)
  never runs under the conformance run.
- Evidence: coverage table in `docs/suite-evaluation.md` section 7; `test/unit/pipeline/bridge.test.ts` ("gives res
  before next() a placeholder whose headers reach the answer on every exit path").
- Why it matters to a third-party author: setting a header before `next()` (a request id, a security header) is a
  common middleware shape; an adapter where `res` is `undefined` there crashes it, and one that drops the header
  loses it silently, and both pass.
- Proposed change: decide in `AsenaContext.res`'s doc comment whether `res` is defined before `next()`; if it is, a
  scenario that sets a header on it before `next()` and expects it on the answer.
- Status: confirmed.

### SE-middleware-04 (GAP, hypothesis)

- Observation: mutation probe M35 (the `onAfterResponse` drain removed) changed no conformance outcome and no unit
  test. No exit path that leaves a frame waiting was found in this adapter, so the drain is a safety net; but no
  scenario would notice a leaked frame either: none counts, per exit path, that the code after every middleware's
  `next()` ran.
- Evidence: M35 in section 7; the bridge's exit-path test (`test/unit/pipeline/bridge.test.ts`, "leaves no
  middleware waiting on next() on any exit path") passes without the drain.
- Why it matters to a third-party author: a bridged onion that leaves one frame waiting per request on some exit path
  leaks a pending promise and whatever it closes over on every such request; timing and cleanup middlewares (metrics,
  transactions) silently skip their after-`next()` half.
- Proposed change: one scenario with a counting middleware (entered / resumed after `next()`) on each exit path - a
  thrown handler, an unmatched path, a contract failure, malformed JSON, an inner short-circuit - asserting both counts
  are equal.
- Status: hypothesis (no leaking path was found to prove the scenario's value).

### SE-middleware-05 (GAP)

- Observation: a middleware that calls `ctx.redirect()` without returning it (the contract types `redirect()` as
  `void`) answered 500 with no `Location` header: the bridge treated it as "neither called `next()` nor answered".
  Fixed in `23797dd` after the last checkpoint; the conformance outcome was 232 pass / 9 fail / 15 skip both with the
  bug (`009e1fd`, `lib/` unchanged up to `252b7f7`) and without it (`197e979`), so no scenario noticed.
- Evidence: `test/unit/pipeline/bridge.test.ts` ("answers with the redirect a global or route middleware makes
  without returning it"); history table in `docs/suite-evaluation.md` section 2.
- Why it matters to a third-party author: an auth guard that redirects to a login page is the most common
  short-circuiting middleware, and the handler-side scenarios accept an unreturned redirect, so an author has no
  reason to expect the middleware side to differ; an adapter that answers 500 there passes every scenario.
- Proposed change: `P1.middleware.024`, a global and a route middleware that call `ctx.redirect('/login')` without
  returning it; assert 302, `Location: /login`, and that the handler did not run.
- Status: confirmed (no scenario exists; the adapter shipped the bug through a green ledger).

### SE-middleware-06 (GAP)

- Observation: headers a middleware sets on `ctx.res` were moved to `set.headers` with `Headers.forEach` into a
  plain record, so of several `Set-Cookie` values only the last reached the answer, before `next()` (the placeholder)
  and after it (a handler that returned no `Response`, or a stream), and a placeholder's `Vary` replaced the one
  `appendResponseHeader` had staged. Fixed in final review round 3: `set-cookie` is staged as an array from
  `getSetCookie()`, `Vary` tokens are merged. With the old staging restored as a probe, the conformance run is
  the same as with the fix (234 pass / 7 fail / 15 skip at `8593c86`), so no scenario notices.
- Evidence: `test/unit/pipeline/bridge.test.ts` ("keeps every Set-Cookie a middleware appends on res, before or
  after next()", "merges res headers into the staged ones instead of replacing them").
- Why it matters to a third-party author: a session middleware that sets a session cookie and a CSRF cookie loses
  one of them silently, and an adapter that collapses `Set-Cookie` passes every scenario.
- Proposed change: a middleware scenario that appends two `Set-Cookie` values to `ctx.res` before `next()` and two
  after it, on a handler returning `ctx.send()` and on one returning a plain value; assert all four with
  `getSetCookie()`.
- Status: confirmed (no scenario exists; the adapter shipped the bug through a green ledger).
