# Suite evaluation: `@asenajs/adapter-conformance` against an Elysia-first adapter

Status: **final (stage 8, numbers rechecked in final review round 4)**. The final numbers come from three runs of
`bun test test/conformance.test.ts --reporter=junit` at the end of stage 8 (identical pass / skip / fail sets) and
from `test/ledger/*.json` (phase `final`), which the ledger gate in `bun run test` compares on every run; the history
table keeps the numbers each earlier checkpoint recorded.

## Summary

An Elysia 1.4.32 adapter built Elysia-first - `app.listen()` owns the server, Elysia's lifecycle hooks carry the
middleware onion, errors, not-found, validation, streaming and WebSockets - ends with:

| Registered | Pass | Skipped by flag | Red, explained | Pending |
| --- | --- | --- | --- | --- |
| 256 | 232 | 15 (`optional.zodValidator`) | 9 | 0 |

- The 9 reds come from **6 root causes**, all in Elysia's own machinery: `%2F` kept in path parameters (B27), a
  whitespace-only JSON body is a `ParseError` (B34), a repeated query key keeps its last value (B31), the validation
  order headers -> params -> query -> body (B35), an HTML bundle served only on its exact path (B30), and the ping
  payload dropped before `.ws()`'s `ping` handler (B39). Six are `ELYSIA-LIMIT`, three `OVERSPEC`; no `SUITE-BUG`.
  Final review round 3 turned the B31 reds green by re-parsing the query per request; round 4 reverted that as E3
  under section 3.3 of the plan (SE-context-02).
- Eight reds fail on the assertion that names their behaviour; `static.022` fails on `static.021`'s cause (a
  cascade). Every red fails in under 20 ms and disturbs nothing after it.
- The suite has no expected-failure mechanism, so the adapter keeps its own ledger and gate; a bare `bun test` is red
  by design.
- 36 mutation probes on green behaviour: **27 caught** by the conformance run, **8 not caught**, 1 n/a. Of the 8,
  one (M31, Elysia's `standardHostname` default) was not caught by this repo's own tests either until stage 8 added
  one; one (M35, the safety-net drain) is caught by nothing because no leaking exit path exists.
- The conformance run alone covers 92.78 % of the lines of `lib/` (99.14 % with this repo's unit tests); the largest
  gap is the whole legacy validator path behind `optional.zodValidator: false` (19.67 % of `legacy.ts`).
- 67 findings, counted by their first type: 34 `GAP`, 14 `DOC`, 8 `ELYSIA-LIMIT`, 5 `OVERSPEC`, 2 `WRONG-REASON`,
  2 `MESSAGE` and 2 positive notes; 5 entries carry a second type (section 6).

## 1. Setup under test

| Item | Value |
| --- | --- |
| Suite | `asena-test-suite` at `5b8f2a1` (detached worktree, clean before and after the build and at the end of stage 8) |
| Conformance package | `@asenajs/adapter-conformance` `0.12.0-dev.0`, built from the suite and packed into `vendor/` |
| Tarball sha256 | `cee84e092f7d25eefd3d9267af21f30f72f82ae4bffab5531c5b833a4dd246f7` |
| Bun | 1.4.4 |
| `@asenajs/asena` | 0.13.0 (npm, one copy) |
| `elysia` | 1.4.32 |
| `@sinclair/typebox` | 0.34.52 (Elysia's peer) |
| zod | not installed |

Descriptor flags:

| Flag | Value | Reason when `false` |
| --- | --- | --- |
| `optional.notFoundHook` | `true` | |
| `optional.unixSocket` | `true` | |
| `optional.routePattern` | `true` | |
| `optional.requestIp` | `true` | |
| `optional.responseHeaders` | `true` | |
| `optional.zodValidator` | `false` | the legacy validator dialect is TypeBox (Elysia's `t`), plan Q3 ([capabilities-off.md](suite-evaluation/capabilities-off.md)) |
| `optional.builtinCors` | `true` | |
| `optional.builtinRateLimiter` | `true` | |

How the package was obtained, and what of it a third party could not have done from the README:
[setup.md](suite-evaluation/setup.md). The only Elysia configuration deviation is `handler.standardHostname: false`
([elysia-first.md](suite-evaluation/elysia-first.md)).

## 2. Scoreboard

### Final, per area

| Area | Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- | --- |
| resolution | 5 | 5 | 0 | 0 | 0 |
| smoke | 4 | 3 | 1 | 0 | 0 |
| routing | 26 | 25 | 0 | 1 | 0 |
| errors | 16 | 15 | 1 | 0 | 0 |
| exceptions | 39 | 38 | 1 | 0 | 0 |
| context | 31 | 28 | 0 | 3 | 0 |
| middleware | 12 | 11 | 1 | 0 | 0 |
| validation | 22 | 10 | 10 | 2 | 0 |
| streaming | 18 | 18 | 0 | 0 | 0 |
| static | 21 | 19 | 0 | 2 | 0 |
| websocket | 24 | 23 | 0 | 1 | 0 |
| lifecycle | 17 | 17 | 0 | 0 | 0 |
| harness | 10 | 9 | 1 | 0 | 0 |
| builtins | 11 | 11 | 0 | 0 | 0 |
| **total** | **256** | **232** | **15** | **9** | **0** |

Red by class: `ELYSIA-LIMIT` 6 (`routing.012`, `context.011`, `.012`, `validation.025`, `.031`, `websocket.032`),
`OVERSPEC` 3 (`context.008`, `static.021`, `.022`). Level reached: `E1` for eight (no E2 design reaches them inside the plan's
lines), `E2` for `websocket.032` (the glue hands an empty `Buffer`; the payload itself is unreachable).

### Baseline: the walking skeleton (stage 1, first measured run)

| Area | Registered | Pass | Skip | Fail |
| --- | --- | --- | --- | --- |
| resolution | 5 | 5 | 0 | 0 |
| smoke | 4 | 1 | 1 | 2 |
| routing | 26 | 21 | 0 | 5 |
| errors | 16 | 3 | 1 | 12 |
| exceptions | 39 | 3 | 1 | 35 |
| context | 31 | 5 | 0 | 26 |
| middleware | 12 | 1 | 1 | 10 |
| validation | 22 | 1 | 10 | 11 |
| streaming | 18 | 0 | 0 | 18 |
| static | 21 | 1 | 0 | 20 |
| websocket | 24 | 0 | 0 | 24 |
| lifecycle | 17 | 15 | 0 | 2 |
| harness | 10 | 8 | 1 | 1 |
| builtins | 11 | 0 | 0 | 11 |
| **total** | **256** | **64** | **15** | **177** |

### History of raw numbers per checkpoint

`bun test test/conformance.test.ts`; "Bun errors" are the "Unhandled error between tests" lines Bun prints, "-"
where the checkpoint did not record them.

| Checkpoint | Commit | Registered | Pass | Fail | Skip | Bun errors | Wall time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| WP-02 walking skeleton | `7bd1afb` | 256 | 64 | 177 | 15 | 2 | 2.7 s |
| WP-03 context surface | `b6b5e61` | 256 | 83 | 158 | 15 | 2 | 2.8 s |
| WP-04 middleware bridge | `e21447d` | 256 | 98 | 143 | 15 | 2 | 2.8 s |
| WP-05 errors and not-found | `52eea18` | 256 | 145 | 96 | 15 | 0 | 2.9 s |
| WP-06 route context contracts | `3e9d762` | 256 | 161 | 80 | 15 | 0 | 2.9 s |
| WP-07 lifecycle, HTML routes, seams | `5a6cd1f` | 256 | 162 | 79 | 15 | 0 | 2.9 s |
| WP-08 legacy validator (stage 3) | `8ba4b7d` | 256 | 162 | 79 | 15 | - | 2.9 s |
| WP-09 static files (stage 4, own branch) | `76cb8ec` | 256 | 178 | 63 | 15 | - | 2.9 s |
| WP-10 streaming (stage 5, own branch) | `1baac42` | 256 | 180 | 61 | 15 | - | 2.9 s |
| WP-11 WebSocket (stage 6, own branch) | `02762f4` | 256 | 186 | 55 | 15 | - | 3.4 s |
| WP-12 built-ins (stage 7, own branch) | `f289601` | 256 | 189 | 52 | 15 | - | 3.4 s |
| WP-13 merged, ledger final, run 1 / 2 / 3 | `61a4a85` | 256 | 232 | 9 | 15 | 0 | 3.92 / 3.90 / 3.92 s |
| WP-14 after the dead-code removal and new tests, run 4 / 5 / 6 | `009e1fd` | 256 | 232 | 9 | 15 | 0 | 3.92 / 3.86 / 3.88 s |
| Final review round 1: middleware redirect fix (SE-middleware-05), refactors, run 7 / 8 / 9 | `197e979` | 256 | 232 | 9 | 15 | 0 | 3.86 / 3.90 / 3.93 s |
| Final review round 3: query getters on `parseQueryFromURL` (SE-context-02 withdrawn), Set-Cookie staging (SE-middleware-06), run 10 / 11 / 12 | `8593c86` | 256 | 234 | 7 | 15 | 0 | 3.94 / 3.95 / 3.89 s |
| Final review round 4: query getters back on `context.query` (SE-context-02 reinstated), run 13 / 14 / 15 | `8a52fe0` | 256 | 232 | 9 | 15 | 0 | 3.85 / 3.91 / 3.86 s |

Stages 4-7 ran on parallel branches, so each row counts its own stage's passes on top of the branch's base, not on
top of the other stages. Stages 4-6 started from stage 2's result (162): static 162 + 16 = 178, streaming 162 + 18 =
180, WebSocket 162 + 24 = 186. Stage 7 started after the static merge (`db9dfe1`, 178): built-ins 178 + 11 = 189.
Merged: 162 + 16 (static) + 18 (streaming) + 24 (WebSocket and `harness.020`) + 11 (built-ins and `smoke.004`) +
`builtins.003`, which needed both streaming and the built-ins = 232.

### Ladder distribution and first-attempt failures

Every first failure was identified at L1 from the printed message, seven times with help from outside the ladder: a
debug print in the adapter's glue (`errors.011`, the answering `exceptions` scenarios, `smoke.003`: `SE-errors-01`),
core's source (`exceptions.026`: `SE-exceptions-01`), and this adapter's own Elysia facts (B30 for `static.021` and
`.022`, B34 for `context.008`). Separately, sources were read before or while implementing an area, logged per area:

| Ladder level | Failure diagnoses (rows of the first-failure logs) | Source reads while implementing |
| --- | --- | --- |
| L1 | 16: 9 from the message alone, 7 with the help above | - |
| L2 | 0 | - (the README was read up front for every area) |
| L3 | 0 | 1: the static fixtures and scenarios (`static.md`) |
| L4 | 0 | 3: the context, validation and built-ins scenario sources (`context.md`, `validation.md`, `builtins.md`) |
| L5 | 0 | 6: hono's middleware `override` (`middleware.md`), hono's static-hook `override` (`static.md`), hono's heartbeat default and `destroy()` bound (`websocket.md`), hono's CORS and ergenecore's rate-limiter options (two reads, `builtins.md`), ergenecore's stream-error reporting for a comparison in a finding (`streaming.md`, SE-streaming-05) |

The 16 diagnosis rows: `context.003`, `.008`, `.011`, `.012`; `errors.011` (with every answering scenario);
`exceptions.001`-`.004` (with the other answering scenarios); `exceptions.026`; `middleware.014`; `routing.012`;
`smoke.003`; `static.021`, `.022`, `.024`; `validation.025`, `.031`; `websocket.032`. The source reads were needed
because the contract and README leave the expected shapes open in static files, built-ins and the zod-gated
scenarios, and leave `override` and the heartbeat default unspecified.

Scenarios that failed after the first honest implementation of their behaviour: `context.003` (Bun's empty Blob
type); every answering errors / exceptions scenario plus `smoke.003` (one cause: an optional logger method called
unguarded); `exceptions.026` (the adapter logged at debug as well as core); `static.024` (no collision check yet);
and the nine reds, which stay red (section 3): `routing.012`, `context.008`, `.011`, `.012`, `static.021`, `.022`,
`validation.025`, `.031`, `websocket.032`. The sixteenth diagnosis row, `middleware.014`, is not on the list: it
failed before its behaviour existed (no context contract until WP-06) and passed once it did. Static files,
streaming, the other WebSocket scenarios and the built-ins passed on their first full run.

## 3. Red-scenario table

Durations are from final run 1 (runs 2 and 3 within 2 ms, `websocket.032` 13.6 / 17.5 ms).

| Id | Class | Level | Elysia behaviour | Failure output (trimmed) | Symptom | Duration | Ladder | Output identifies the divergence? | Fails in the right place? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `P1.routing.012` | ELYSIA-LIMIT | E1 | `%2F` kept encoded in params (B27) | `- "id": "a/b"` / `+ "id": "a%2Fb"` | assertion | 3.3 ms | L1 | yes at L1 | the assertion that names the behaviour |
| `P1.context.008` | OVERSPEC | E1 | whitespace-only JSON is a `ParseError` (B34) | `"json, whitespace only"`, `- 200 {first: {}, second: {}}` / `+ 400 "Bad Request"` | assertion | 4.2 ms | L1 | yes at L1 (the case label names the input) | the assertion that names the behaviour |
| `P1.context.011` | ELYSIA-LIMIT | E1 | repeated query key keeps the last value (B31) | `color: [ - "red", "blue" ]` | assertion | 2.9 ms | L1 | yes at L1 | yes |
| `P1.context.012` | ELYSIA-LIMIT | E1 | same as `.011` | `- color: ["red", "blue"]` / `+ color: "blue"` | assertion | 2.7 ms | L1 | yes at L1 | yes |
| `P1.validation.025` | ELYSIA-LIMIT | E1 | validation order headers -> params -> query -> body (B35) | `path: "/contract/order/x"`, `- target: "body"` / `+ target: "headers"` | assertion | 3.5 ms | L1 | yes at L1 (the printed title `[P1.validation.025] ... validate in that order` names the order; the diff alone shows a target) | yes |
| `P1.validation.031` | ELYSIA-LIMIT | E1 | same as `.025` | `"middleware",` `- "body",` `"query",` `+ "body",` | assertion | 3.3 ms | L1 | yes at L1 | yes, after the transform checks passed |
| `P1.static.021` | OVERSPEC | E1 | an HTML bundle is native only on its exact path (B30) | `Expected to contain: "<h1>Asena Test</h1>"` / `Received: "{}"` | assertion | 3.1 ms | L1 + B30 | no (`{}` does not say "JSON from the router"; this adapter's measured fact B30 found it) | yes |
| `P1.static.022` | OVERSPEC | E1 | same as `.021` | the same, for `/ui-inherited/home/` | cascade | 3.7 ms | L1 + B30 | no (as `.021`) | no: the scenario is about inheritance, it fails on `.021`'s cause |
| `P1.websocket.032` | ELYSIA-LIMIT | E2 | `ping` handlers get no payload (B39) | `expect(ping.payload).toBe('p')` / `Expected: "p"` / `Received: ""` | assertion | 16.0 ms | L1 | yes at L1 | yes |

Does the output alone identify the divergence: 7 yes at L1, 0 only with the README, 2 no (`static.021`, `.022`).

Each red's finding: `routing.012` SE-routing-01; `context.008` SE-context-01; `context.011` / `.012` SE-context-02;
`validation.025` / `.031` SE-validation-01; `static.021` / `.022` SE-static-01; `websocket.032` SE-websocket-01.

## 4. Cascade analysis

9 reds from 6 root causes (ratio 0.67). Only one red is a cascade in the plan's sense (`static.022`); the other
same-cause pairs each assert their own shape of the one behaviour.

| Root cause | Reds | Unverified after the first failing `expect` |
| --- | --- | --- |
| B27 `%2F` in params | `routing.012` | nothing (the `%2F` case is last) |
| B34 whitespace JSON | `context.008` | nothing: the case table is compared as a whole, so the other four empty-body cases are checked in the same assertion and pass |
| B31 query keeps the last value | `context.011`, `.012` | nothing (each asserts one shape) |
| B35 validation order | `validation.025`, `.031` | `.025`: the remaining six order cases and `calls.handler`; `.031`: `middlewareSaw` (the contract's "input throws before validation") |
| B30 trailing-slash HTML | `static.021`, `.022` | `.021`: nothing; `.022`: nothing further (the slash spelling is the last loop iteration), but its inheritance check is reached only because the canonical spelling is requested first |
| B39 ping payload | `websocket.032` | nothing (the payload is the last assertion) |

What goes unverified for this adapter because of the reds: the six remaining order cases of `.025` and
`middlewareSaw` in `.031` - this repo's unit tests cover both (`test/unit/contract/contract.test.ts`).

## 5. Run robustness

- Wall time: 3.86-3.92 s for 256 scenarios over six runs; in run 1 the scenarios' own times add up to 3.89 s. Ten scenarios
  take over 100 ms, all green and all waiting inside the scenario: `builtins.013` (508 ms, a refill interval),
  `websocket.031` (506 ms, proving that no adapter ping arrives), `websocket.020`, `.021`, `.023`, `.025` (about
  305 ms each), `websocket.003`, `.041` (about 204 ms), `websocket.033` (114 ms, waiting for a drain) and `.030`
  (106 ms, a heartbeat interval). No scenario reaches a timeout; every red fails in under 20 ms.
- Determinism: six identical runs in stage 8 (same pass / skip / fail sets), as in stage 1; the ledger
  has no flaky allowance and none was needed.
- Containment: no final run prints "Unhandled error between tests". Across the 37 mutation probes (section 7) every
  mutation failed only the scenarios that assert its behaviour: M36 (nullish throws no longer carried, which in stage
  1 crashed Elysia's error path) fails exactly `exceptions.033.null` / `.undefined`; nothing after them.
- Stage 1 observation, still valid: a crash in Elysia's error path is reported by Bun as "Unhandled error between
  tests" and attributed to the running scenario, so the junit report shows a failure, not a separate error count. The
  run completes. Bun's development-mode HTML error page (B42) never reached a scenario in the final runs.
- Elysia's `listen()` adds one `beforeExit` listener per app and never removes it (B16); nearly every scenario boots
  its own app and Bun 1.4.4 prints no warning, so the leak is invisible to the suite (SE-lifecycle-02).
- What the suite offers an adapter that cannot be fully green: nothing. There is no expected-failure or
  known-divergence mechanism for a behaviour (the `divergences` descriptor member covers one routing flag), so this
  adapter keeps `test/ledger/*.json` and `test/conformance.ledger.test.ts`, which run the entry in a subprocess,
  parse its junit report and compare every id. A third party would have to build the same.

## 6. Findings index

| Id | Type | Area | One line |
| --- | --- | --- | --- |
| SE-setup-01 | DOC | setup | the README's install line cannot work: the package is not on npm |
| SE-setup-02 | DOC | setup | the flags table says "core 0.12" while the peer range is `^0.13.0` |
| SE-setup-03 | MESSAGE | setup | no source maps: stacks point into `dist/` (C16) |
| SE-setup-04 | DOC | setup | `defineContext(schemas: object)` forces `as never` in every descriptor (C17) |
| SE-resolution | - | resolution | no findings |
| SE-routing-01 | ELYSIA-LIMIT | routing | `%2F` stays encoded in a path parameter |
| SE-routing-02 | WRONG-REASON | routing | a double decode turns `.012` green (M06, C7) |
| SE-routing-03 | GAP | routing | a `Host` shorter than four characters is never sent (B26, M31) |
| SE-routing-04 | GAP | routing | the unslashed-prefix divergence has no scenario (C10) |
| SE-context-01 | OVERSPEC | context | `.008` requires `{}` for a whitespace-only JSON body; no contract line states it |
| SE-context-02 | ELYSIA-LIMIT | context | repeated query keys keep only the last value (routes without a query contract) |
| SE-context-03 | ELYSIA-LIMIT | context | a JSON-looking cookie is re-serialised, not returned as sent |
| SE-context-04 | GAP, DOC | context | no answer is pinned for a handler that returns nothing (M30, C15) |
| SE-context-05 | GAP | context | cookies in a global middleware on an unmatched path are untested (D13) |
| SE-context-06 | GAP | context | no scenario uses `getWebSocketValue()` or assigns `ctx.res` |
| SE-context-07 | OVERSPEC | context | fixtures read `req.url`, `res.status` although `R` / `S` are adapter types (C14) |
| SE-middleware-01 | GAP | middleware | a middleware that neither calls `next()` nor answers has no scenario |
| SE-middleware-02 | GAP | middleware | `override: true` has no scenario (C11) |
| SE-middleware-03 | GAP, DOC | middleware | `ctx.res` before `next()` is unstated and unexercised |
| SE-middleware-04 | GAP (hypothesis) | middleware | nothing counts that every middleware resumes after `next()` on every exit path (M35) |
| SE-middleware-05 | GAP | middleware | a middleware's unreturned `ctx.redirect()` answered 500 through a green ledger |
| SE-middleware-06 | GAP | middleware | several `Set-Cookie` values on `ctx.res` collapsed to the last one through a green ledger |
| SE-errors-01 | MESSAGE | errors | an exception inside the adapter's error glue shows only as a wrong status |
| SE-errors-02 | GAP | errors | no error handler answers 200, so B24 goes unnoticed (C8, M05) |
| SE-errors-03 | GAP | errors | the default 404's content type is never asserted (M01) |
| SE-errors-04 | DOC | errors | the default 404 / 500 bodies and 403 for `false` are pinned but undocumented (C2) |
| SE-errors-05 | DOC | errors | the log-line rules the scenarios enforce are not in the README (C3) |
| SE-errors-06 | GAP | errors | malformed JSON on a route with its own middlewares is untested |
| SE-exceptions-01 | DOC | exceptions | "core logs a `@Catch` answer at debug, the adapter must not" is stated nowhere |
| SE-exceptions-02 | note | exceptions | the nullish-throw scenarios fail readably (C9) |
| SE-exceptions-03 | GAP | exceptions | a not-found handler that throws is untested |
| SE-validation-01 | ELYSIA-LIMIT | validation | Elysia cannot validate in the documented body/form -> query -> params -> headers order |
| SE-validation-02 | GAP | validation | no scenario sends several issues, a numeric index or a dotted key |
| SE-validation-03 | GAP | validation | no scenario checks that `getBody()` / `getParseBody()` return the validated output |
| SE-validation-04 | GAP | validation | the contract 415 rule is untested for an untyped or unparsed media type |
| SE-validation-05 | ELYSIA-LIMIT | validation | a query contract switches Elysia's query parser: commas split, JSON-looking values parsed |
| SE-validation-06 | ELYSIA-LIMIT, GAP | validation | a body contract on GET / HEAD is never validated by Elysia; the adapter refuses the route at registration |
| SE-validation-07 | GAP, DOC | validation | the zod flag hides a mostly dialect-neutral legacy contract (C5) |
| SE-validation-08 | OVERSPEC (hypothesis) | validation | zod shapes in `errors.042`, `validation.006`, `.008` (C4) |
| SE-validation-09 | ELYSIA-LIMIT | validation | a coercing `params` schema answers 500 on Bun |
| SE-streaming-01 | GAP | streaming | no scenario calls `write` / `writeln` on an SSE writer |
| SE-streaming-02 | GAP | streaming | no scenario checks backpressure |
| SE-streaming-03 | DOC | streaming | when status and headers of a stream reach the client is unstated |
| SE-streaming-04 | DOC | streaming | `stream()`'s default content type is unstated |
| SE-streaming-05 | DOC | streaming | an unhandled stream error's fate is unstated |
| SE-streaming-06 | GAP | streaming | early stream failures and several writer paths are never reached |
| SE-static-01 | OVERSPEC | static | a `@Page`'s trailing-slash spelling is required but not documented |
| SE-static-02 | OVERSPEC | static | `.024` matches the first-party error text (C6) |
| SE-static-03 | GAP | static | no scenario serves a symlink |
| SE-static-04 | DOC | static | static-serve params typed required but set `undefined`; static rules only in titles |
| SE-static-05 | DOC | static | which path `onFound` / `onNotFound` receive is unstated |
| SE-static-06 | GAP | static | an unreadable file is never served |
| SE-websocket-01 | ELYSIA-LIMIT | websocket | Elysia drops the ping / pong payload |
| SE-websocket-02 | GAP | websocket | text frames are re-serialised; no scenario sends one whose bytes change (D7, M33) |
| SE-websocket-03 | GAP | websocket | no scenario sets `maxPayloadLimit` or the other `WSOptions` |
| SE-websocket-04 | DOC | websocket | the heartbeat default without `heartbeatInterval` is unstated |
| SE-websocket-05 | GAP | websocket | no scenario makes a WebSocket handler throw |
| SE-websocket-06 | note | websocket | the one red fails readably and fast |
| SE-websocket-07 | GAP | websocket | a stuck `transport.destroy()` and a transport without `publishRemote()` are untested |
| SE-lifecycle-01 | GAP | lifecycle | a second app on a taken port is untested (B19) |
| SE-lifecycle-02 | GAP | lifecycle | process listener leaks across restarts are untested (B16) |
| SE-lifecycle-03 | GAP | lifecycle | `.042` stops twice but never checks that nothing is printed (M34) |
| SE-lifecycle-04 | DOC | lifecycle | the lifecycle area's `Proxy` and `#private` members are not in the README (C13) |
| SE-lifecycle-05 | GAP, DOC | lifecycle | `attachDevtools` has neither flag nor scenario (C12) |
| SE-harness-01 | WRONG-REASON | harness | eight harness scenarios check core's harness, not the adapter |
| SE-builtins-01 | GAP | builtins | no scenario tells two rate-limit keys apart (M24) |
| SE-builtins-02 | DOC | builtins | `X-RateLimit-Limit` and the unit of `refillRate` are unstated |
| SE-builtins-03 | GAP | builtins | what counts as a preflight, and the CORS defaults, are unpinned |

`SE-resolution` is the explicit "no findings" line of `resolution.md`, not a finding; `smoke.md` refers to
`SE-errors-01`. 67 entries; by first type GAP 34, DOC 14, ELYSIA-LIMIT 8, OVERSPEC 5, WRONG-REASON 2, MESSAGE 2,
note 2. The index lists exactly the ids defined in the area files and `setup.md`.

The `capabilities-off.md` and `elysia-first.md` files hold no findings of their own; they map the skipped ids and the
implementation levels.

## 7. Mutation probes and coverage by conformance

### Mutation probes

Procedure: each mutation applied to the working tree, `bun run test` run (the ledger gate plus this repo's unit
tests), the file restored with `git checkout --`; none was committed. "Caught by" lists the ledger's `pass` ids that
failed. Unit tests that failed are named where the conformance run did not catch the mutation.

| # | Mutation | Conformance | This repo's unit tests |
| --- | --- | --- | --- |
| M01 | default 404 as `text/plain` | **not caught** (SE-errors-03) | static "answers a missing file with the JSON 404 ..." |
| M02 | default 500 body carries `error.message` | `errors.010`, `.015`, `exceptions.020`, `.023`, `.031`, `.033.{bigint,null,number,object,undefined}`, `.034`, `.053.declines` | 7 tests |
| M03 | no log line for the default 500 | `errors.020`, `.022`, `exceptions.020`, `.023`, `.031`, `.033.{bigint,null,number,object,undefined}`, `.053.declines`, `.060` | 8 tests |
| M04 | log line with a status other than the response's | `errors.022`, `exceptions.020`, `.023`, `.031`, `.033.{bigint,null,number,object,undefined}`, `.053.declines`, `.060` | 1 test |
| M05 | error glue does not set `set.status` (B24) | **not caught** (SE-errors-02) | errors "keeps a 200 the error handler answers with (B24)" |
| M06 | path parameters decoded once more | n/a (`routing.012`, red) - and the mutation turns that red green with no regression (SE-routing-02) | context "getParam answers what Elysia delivers ..." |
| M07 | `getQuery` answers `''` for a missing key | `context.013` | none |
| M08 | second `getBody()` rejects | `context.007` | 1 test |
| M09 | `setResponseHeader` appends | `context.060` | none |
| M10 | a middleware's `false` answers 401 | `middleware.020`, `websocket.010` | 2 tests |
| M11 | global middlewares skipped on unmatched paths | `builtins.004`, `context.045`, `middleware.003`, `routing.071` | 5 tests |
| M12 | `AsyncLocalStorage` snapshot dropped | `middleware.030` | 3 tests |
| M13 | `onNotFound` gets the path with its query string | `exceptions.040`, `routing.050`, `.051` | 1 test |
| M14 | HEAD answers with a body | `routing.022` (on its `content-type` assertion; Bun sends no HEAD body, so the body assertion is not what fails) | none |
| M15 | `stop(false)` closes in-flight requests | `lifecycle.041` | none |
| M16 | `stop()` skips the WebSocket `shutdown()` | `websocket.043` | 2 tests |
| M17 | static: no root-containment check | `static.010`, `.011` | 3 tests |
| M18 | static: path decoded twice | `static.010` | 1 test |
| M19 | SSE: multi-line data not split | `streaming.004` | 1 test |
| M20 | stream: `onAbort` never fires | `streaming.008` | 1 test |
| M21 | ws: `socket.publish` also reaches the sender (`publishToSelf: true`) | `websocket.025` | 2 tests |
| M22 | ws: `native` strategy still sends adapter pings | `websocket.031` | 1 test |
| M23 | CORS: any origin echoed despite an allow-list | `builtins.005` | 2 tests |
| M24 | rate limiter: `keyGenerator` ignored | **not caught** (SE-builtins-01) | rate limiter "keeps one bucket per key" and 2 more |
| M25 | a tampered signed cookie is accepted | `context.034` | 2 tests |
| M26 | contract: validated value not what `input` carries | `validation.020` | 2 tests |
| M27 | middlewares moved to `beforeHandle`, after validation | `builtins.001`, `.007`, `middleware.014` | 9 tests |
| M28 | `hostname` passed together with `unix` | `harness.020`, `lifecycle.004` | 8 tests |
| M29 | staged response headers dropped from an error answer | `builtins.004` only (a global CORS preflight on an unmatched path); no errors or exceptions scenario | 4 tests |
| M30 | a handler returning nothing answers 500 | **not caught** (SE-context-04) | context "answers an empty 200 for a handler that returns nothing" and 1 more |
| M31 | `standardHostname` back to Elysia's default (B26) | **not caught** (SE-routing-03) | not caught before stage 8; now lifecycle "routes fetch-routed requests whose Host is shorter than four characters" |
| M32 | ws: an upgrade middleware runs twice per upgrade | `websocket.011` | 1 test |
| M33 | ws: a text frame `42` reaches `onMessage` as a number | **not caught** (SE-websocket-02) | 2 tests |
| M34 | `stop()` twice prints Elysia's "isn't running" line | **not caught** (SE-lifecycle-03) | lifecycle "prints nothing for stop() before start() and for a second stop() (B17)" |
| M35 | the `onAfterResponse` drain removed | **not caught** (SE-middleware-04) | not caught: no exit path leaves a frame |
| M36 | a nullish throw not carried: Elysia crashes (B7) | `exceptions.033.null`, `.033.undefined` | 1 test |

Totals: 27 caught, 8 not caught, 1 n/a. Notes:

- M32 was first built with the middlewares as an array `beforeHandle`; that variant changed nothing because Elysia
  runs an array `beforeHandle` once per upgrade (new fact, `test/unit/elysia/ws.test.ts`). The row above is the
  single-function variant.
- Extra probe X01 (seed C18): the application's `serveOptions` no longer passed to `listen()` - caught by
  `lifecycle.010`, `.011`.
- M31 is the only probe that also passed this repo's unit tests: B26 was pinned on plain Elysia only. Stage 8 added
  the adapter-level test (commit `bfb943e`), red against the mutation.

### Coverage by conformance alone

`bun test test/conformance.test.ts --coverage` at the end of stage 8: 92.40 % of functions, 92.78 % of lines of
`lib/` (`bun test --coverage`, unit tests included: 98.16 % / 99.14 % after the stage 8 review's three tests). Files at 100 % are left out.

| File | Lines | Uncovered (conformance alone) | Classification |
| --- | --- | --- | --- |
| `lib/validation/legacy.ts` | 19.67 % | almost all | behind `optional.zodValidator: false` (`capabilities-off.md`) |
| `lib/errors.ts` | 58.54 % | `ValidationError` and its issue mapping | behind the flag (legacy validator) |
| `lib/ElysiaAdapter.ts` | 89.94 % | `app` getter; start racing a stop; the legacy-validator mount | adapter-internal (test accessor, restart guards); behind the flag |
| `lib/ElysiaContextWrapper.ts` | 89.26 % | non-UTF-8 `BufferSource` secret; number / boolean cookie values; the `context` getter; the `res` setter; `getWebSocketValue`; the jar for an unmatched request | adapter-internal defence; SE-context-03; adapter extra; GAP SE-context-06 (twice); GAP SE-context-05 |
| `lib/ElysiaWebsocketAdapter.ts` | 86.27 % | a service without a namespace; no `publishRemote()`; a throwing socket `close()`; the `destroy()` bound; a throwing handler | defence; GAP SE-websocket-07 (three); GAP SE-websocket-05 |
| `lib/pipeline/bridge.ts` | 93.52 % | a middleware that neither calls `next()` nor answers; `res` staged before `next()`; route middlewares on a malformed body | GAP SE-middleware-01, SE-middleware-03, SE-errors-06 |
| `lib/pipeline/errorGlue.ts` | 82.43 % | a throwing not-found handler; the glue's own failure paths; the stream-failure answer | GAP SE-exceptions-03; adapter-internal defence (B42: the hook must never throw); GAP SE-streaming-06 |
| `lib/pipeline/handlerGlue.ts` | 82.86 % | the early stream failure | GAP SE-streaming-06 |
| `lib/stream/index.ts`, `writer.ts` | 92.31 %, 86.75 % | error callback that throws; failure before the first chunk; non-`Error` throw; `closed`; `pipe()` of byte chunks and after `close()`; `onAbort` after the abort | GAP SE-streaming-06 |
| `lib/static/index.ts` | 96.36 % | a missing root; an unreadable file | boot refusal (defence, SE-static-04); GAP SE-static-06 |
| `lib/validation/contract.ts` | 86.25 % | the issue fallback; reading a body Elysia left unparsed; the GET / HEAD body refusal; the form 415 | defence; GAP SE-validation-04; SE-validation-06; GAP SE-validation-04 |
| `lib/middlewares/CorsMiddleware.ts` | 94.59 % | `exposedHeaders`, `maxAge` | GAP SE-builtins-03 |
| `lib/middlewares/RateLimiterMiddleware.ts` | 88.68 % | invalid options; eviction | adapter-internal |

Dead code found and deleted: the wrapper's `setValidated` / `completeValidatedInput` (core's `ContractInputContext`,
used only by `prepareContextValidation`, which this adapter does not call), commit `f160c2b`. Lines no test reaches
at all after stage 8 (`bun test --coverage`): a namespace-less service, the error glue's last-resort fallbacks, the handler glue without a stream-failure callback,
a late `onAbort`, an abort listener that throws synchronously, `pipe()` of `ArrayBuffer` / `DataView` chunks or after
`close()`, the contract issue fallback and a `TransformDecodeError` without an inner error in the per-request legacy
check; all defence or listed under a GAP above.

### Appendix C and D seeds

| Seed | Resolution | Evidence |
| --- | --- | --- |
| C1 | confirmed | SE-setup-01 |
| C2 | confirmed | SE-errors-04 (M02, M10 show the defaults are asserted) |
| C3 | confirmed | SE-errors-05, SE-exceptions-01 |
| C4 | hypothesis (sources only; zod-gated, never run) | SE-validation-08 |
| C5 | confirmed | SE-validation-07, `capabilities-off.md` |
| C6 | confirmed | SE-static-02 |
| C7 | confirmed, and worse than seeded: the double decode turns the red green | SE-routing-02 (M06) |
| C8 | confirmed | SE-errors-02 (M05) |
| C9 | confirmed (positive) | SE-exceptions-02 (M36) |
| C10 | confirmed | SE-routing-04 |
| C11 | confirmed | SE-middleware-02 |
| C12 | confirmed | SE-lifecycle-05 |
| C13 | confirmed from the sources; not encountered (no `#private` here) | SE-lifecycle-04 |
| C14 | confirmed from the sources; no effect here | SE-context-07 |
| C15 | confirmed | SE-context-04 (M30) |
| C16 | confirmed | SE-setup-03 |
| C17 | confirmed | SE-setup-04 |
| C18 | refuted: `lifecycle.010` / `.011` catch dropped `serveOptions` (X01); `routing.024` / `.025` need the adapter to register `TRACE` / `CONNECT` routes | X01 above |
| D1 | confirmed: red, ELYSIA-LIMIT | SE-routing-01 |
| D2 | confirmed: red, ELYSIA-LIMIT | SE-context-02 |
| D3 | confirmed: red, ELYSIA-LIMIT | SE-validation-01 |
| D4 | confirmed: `validation.021` passes (flat paths) | ledger |
| D5 | red as predicted, but `OVERSPEC`, not `ELYSIA-LIMIT` | SE-static-01 |
| D6 | confirmed: red | SE-websocket-01 |
| D7 | confirmed: 13 scenarios depend on the re-serialisation; GAP | SE-websocket-02 |
| D8 | not applicable: no scenario returns a hand-built `Response` without a content type next to a cookie or staged header | - |
| D9 | confirmed: pass at E2 | M36 |
| D10 | confirmed: pass at E2 | M12 |
| D11 | `middleware.014` confirmed (M27); `validation.031` red for the B35 order, not for the middleware order | SE-validation-01 |
| D12 | confirmed: `static.013` passes | ledger |
| D13 | confirmed for `Host: x` (SE-routing-03), a taken port (SE-lifecycle-01), the not-found cookie jar (SE-context-05), `beforeExit` (SE-lifecycle-02); the dropped jar cookie does not exist (B25 corrected) | `elysia-first.md` |
| D14 | confirmed | SE-validation-07 |
| D15 | not applicable: no final red reaches Bun's error page | section 5 |

The optional differential probe against `@asenajs/ergenecore@5.1.0` and `@asenajs/hono-adapter@5.2.0` was not run;
where a first-party choice was needed it was read from their sources (L5, section 2).

## 8. Not evaluated

- Part 2 of the suite (its parity and ecosystem packages); only Part 1, `@asenajs/adapter-conformance`, was run.
- The zod legacy dialect (`optional.zodValidator: false`): the 15 scenarios never ran here; their TypeBox
  counterparts are this repo's unit tests.
- `attachDevtools` (not implemented, plan Q5; the suite has no scenario either).
- Real TLS, HTTP/2, Node, Deno, Windows; `NODE_ENV=production` (Elysia's development-mode behaviour, B42, was the
  only mode measured).
- Elysia 2.x (`next` / `rc`); every fact holds for Elysia 1.4.32 on Bun 1.4.4 only.
- Performance and memory under load.
- The differential probe against the published first-party adapters.
