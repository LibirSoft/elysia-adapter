# Suite evaluation: `@asenajs/adapter-conformance` against an Elysia-first adapter

Status: **stage 2 (HTTP contract core)**. Sections marked _open_ are filled by later stages.

## 1. Setup under test

| Item | Value |
| --- | --- |
| Suite | `asena-test-suite` at `5b8f2a1` (detached worktree, clean before and after the build) |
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
| `optional.zodValidator` | `false` | the legacy validator dialect is TypeBox (Elysia's `t`), plan Q3 |
| `optional.builtinCors` | `true` | |
| `optional.builtinRateLimiter` | `true` | |

How the package was obtained, and what of it a third party could not have done from the README: [setup.md](suite-evaluation/setup.md).

## 2. Scoreboard

### Baseline: the walking skeleton (stage 1, first measured run)

`bun test test/conformance.test.ts`, three runs with identical pass / skip / fail sets.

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

The measured totals match the planner's count from the sources (256 registered, 15 gated by `optional.zodValidator`).
Every fail is `pending` in the ledger under the work order that owns it; none is classified yet.

### History of raw numbers per checkpoint

| Checkpoint | Commit | Registered | Pass | Fail | Skip | Bun errors | Wall time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| WP-02 walking skeleton | `7bd1afb` | 256 | 64 | 177 | 15 | 2 | 2.7 s |
| WP-03 context surface | `b6b5e61` | 256 | 83 | 158 | 15 | 2 | 2.8 s |
| WP-04 middleware bridge | `e21447d` | 256 | 98 | 143 | 15 | 2 | 2.8 s |
| WP-05 errors and not-found | `52eea18` | 256 | 145 | 96 | 15 | 0 | 2.9 s |
| WP-06 route context contracts | `3e9d762` | 256 | 161 | 80 | 15 | 0 | 2.9 s |
| WP-07 lifecycle, HTML routes, seams | WP-07 commit | 256 | 162 | 79 | 15 | 0 | 2.9 s |

"Bun errors" are the "Unhandled error between tests" Bun reports; both came from `P1.exceptions.033.null` /
`.undefined` (see section 5) and disappeared with the nullish-throw carrier of WP-05.

### After stage 2

The 170 ids stage 2 owns are each `pass` (162) or `red` (8); none is `pending`. The other 71 failing ids are
`pending` under WP-09 (16), WP-10 (18), WP-11 (25), WP-12 (11) and WP-13 (1).

| Area | Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- | --- |
| resolution | 5 | 5 | 0 | 0 | 0 |
| smoke | 4 | 2 | 1 | 0 | 1 |
| routing | 26 | 25 | 0 | 1 | 0 |
| errors | 16 | 15 | 1 | 0 | 0 |
| exceptions | 39 | 38 | 1 | 0 | 0 |
| context | 31 | 28 | 0 | 3 | 0 |
| middleware | 12 | 11 | 1 | 0 | 0 |
| validation | 22 | 10 | 10 | 2 | 0 |
| streaming | 18 | 0 | 0 | 0 | 18 |
| static | 21 | 3 | 0 | 2 | 16 |
| websocket | 24 | 0 | 0 | 0 | 24 |
| lifecycle | 17 | 17 | 0 | 0 | 0 |
| harness | 10 | 8 | 1 | 0 | 1 |
| builtins | 11 | 0 | 0 | 0 | 11 |
| **total** | **256** | **162** | **15** | **8** | **71** |

### Red by class, ladder distribution, first-attempt failures

Red by class after stage 2: `OVERSPEC` 3 (`context.008`, `static.021`, `.022`), `ELYSIA-LIMIT` 5 (`routing.012`,
`context.011`, `.012`, `validation.025`, `.031`). Root causes: 5 (B27, B31, B34, B35, B30) for 8 reds.

Ladder: every stage 2 first failure was identified at L1 from the printed message, twice with a debug print in the
adapter's own glue (`SE-errors-01`) and once with a look at core's source (`SE-exceptions-01`). The scenario and fixture
sources of each area were read before implementing it (L4, logged per area); the hono adapter's source was read once,
for the meaning of `override: true` (L5, `middleware.md`).

Scenarios that failed after the first honest implementation of their behaviour: `context.003` (Bun's empty Blob
type), every answering errors / exceptions scenario plus `smoke.003` (one cause: an optional logger method called
unguarded), `exceptions.026` (the adapter logged at debug as well as core).

## 3. Red-scenario table

| Id | Class | Level | Elysia behaviour | Failure output (trimmed) | Symptom | Duration | Ladder | Output identifies the divergence? | Fails in the right place? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `P1.routing.012` | ELYSIA-LIMIT | E1 | `%2F` kept encoded in params (B27) | `- "id": "a/b"` / `+ "id": "a%2Fb"` | assertion | 3 ms | L1 | yes at L1 | the assertion that names the behaviour |
| `P1.context.008` | OVERSPEC | E1 | whitespace-only JSON is a `ParseError` (B34) | `"json, whitespace only"`, `- 200 {first: {}, second: {}}` / `+ 400 "Bad Request"` | assertion | 5 ms | L1 | yes at L1 (the case label names the input) | the assertion that names the behaviour |
| `P1.context.011` | ELYSIA-LIMIT | E1 | repeated query key keeps the last value (B31) | `color: [ - "red", "blue" ]` | assertion | 3 ms | L1 | yes at L1 | yes |
| `P1.context.012` | ELYSIA-LIMIT | E1 | same as `.011` | `- color: ["red", "blue"]` / `+ color: "blue"` | assertion | 3 ms | L1 | yes at L1 | yes |
| `P1.validation.025` | ELYSIA-LIMIT | E1 | validation order headers -> params -> query -> body (B35) | `path: "/contract/order/x"`, `- target: "body"` / `+ target: "headers"` | assertion | 16 ms | L1 | only with the scenario title (the diff shows a target, not an order) | yes |
| `P1.validation.031` | ELYSIA-LIMIT | E1 | same as `.025` | `"middleware",` `- "body",` `"query",` `+ "body",` | assertion | 5 ms | L1 | yes at L1 | yes, after the transform checks passed |
| `P1.static.021` | OVERSPEC | E1 | an HTML bundle is native only on its exact path (B30) | `Expected to contain: "<h1>Asena Test</h1>"` / `Received: "{}"` | assertion | 13 ms | L1 | only with B30 (`{}` does not say "JSON from the router") | yes |
| `P1.static.022` | OVERSPEC | E1 | same as `.021` | the same, for `/ui-inherited/home/` | cascade | 5 ms | L1 | only with B30 | no: the scenario is about inheritance, it fails on `.021`'s cause |

## 4. Cascade analysis

After stage 2: 8 reds from 5 root causes.

| Root cause | Reds | Unverified after the first failing `expect` |
| --- | --- | --- |
| B31 query keeps the last value | `context.011`, `.012` | nothing (each asserts one shape) |
| B34 whitespace JSON | `context.008` | nothing: the case table is compared as a whole, so the other four empty-body cases are checked in the same assertion and pass |
| B27 `%2F` in params | `routing.012` | nothing (the `%2F` case is last) |
| B35 validation order | `validation.025`, `.031` | `.025`: the remaining six order cases and `calls.handler`; `.031`: `middlewareSaw` (the contract's "input throws before validation") |
| B30 trailing-slash HTML | `static.021`, `.022` | `.022`: nothing further (the slash spelling is the last loop iteration) |

The rest of section 4 is _open_ until stage 8.

## 5. Run robustness

Observations from the stage 1 and 2 runs, to be completed:

- Since WP-05 no scenario crashes the run: the nullish throws are carried past Elysia, and the wall time stays at
  about 2.9 s for 256 scenarios.
- In stage 1, a thrown `null` / `undefined` crashed Elysia's own error path (`TypeError: null is not an object (evaluating
  'error.code')`). Under `bun test` the server-side crash is reported as "Unhandled error between tests" and attributed
  to the running scenario, so the junit report shows `P1.exceptions.033.null` / `.undefined` as failures carrying that
  `TypeError`; the junit header carries no separate error count. The run itself completes.
- The same Bun behaviour means an Elysia fact about Bun's error page (B42) cannot be pinned inside `bun test`: it is
  measured through a subprocess fixture (`test/unit/elysia/fixtures/uncaught-server.ts`).
- The slowest scenario of the skeleton run is `P1.websocket.041` at about 2 s; everything else is under 30 ms.
- The suite has no expected-failure mechanism, so this adapter keeps its own ledger (`test/ledger/*.json`, gate
  `test/conformance.ledger.test.ts`).

## 6. Findings index

| Id | Type | Area | One line |
| --- | --- | --- | --- |
| SE-setup-01 | DOC | setup | the README's install line cannot work: the package is not on npm |
| SE-setup-02 | DOC | setup | the flags table says "core 0.12" while the peer range is `^0.13.0` |
| SE-context-01 | OVERSPEC | context | `.008` requires `{}` for a whitespace-only JSON body; no contract line states it |
| SE-context-02 | ELYSIA-LIMIT | context | repeated query keys keep only the last value (routes without a query contract) |
| SE-context-03 | ELYSIA-LIMIT | context | a JSON-looking cookie is re-serialised, not returned as sent |
| SE-routing-01 | ELYSIA-LIMIT | routing | `%2F` stays encoded in a path parameter; `%2541` is unprobed |
| SE-middleware-01 | GAP | middleware | a middleware that neither calls `next()` nor answers has no scenario |
| SE-middleware-02 | GAP | middleware | `override: true` has no scenario (C11) |
| SE-errors-01 | MESSAGE | errors | an exception inside the adapter's error glue shows only as a wrong status |
| SE-errors-02 | GAP | errors | no error handler answers 200, so B24 goes unnoticed (C8) |
| SE-exceptions-01 | DOC | exceptions | "core logs a `@Catch` answer at debug, the adapter must not" is stated nowhere |
| SE-exceptions-02 | note | exceptions | the nullish-throw scenarios fail readably (C9) |
| SE-validation-01 | ELYSIA-LIMIT | validation | Elysia cannot validate in the documented body/form -> query -> params -> headers order |
| SE-validation-02 | GAP | validation | no scenario sends several issues, a numeric index or a dotted key |
| SE-validation-03 | GAP | validation | no scenario checks that `getBody()` / `getParseBody()` return the validated output |
| SE-validation-04 | GAP | validation | the contract 415 rule is untested for an untyped or unparsed media type |
| SE-validation-05 | ELYSIA-LIMIT | validation | a query contract switches Elysia's query parser: commas split, JSON-looking values parsed |
| SE-validation-06 | ELYSIA-LIMIT, GAP | validation | a body contract on GET / HEAD is never validated by Elysia; the adapter refuses the route at registration |
| SE-static-01 | OVERSPEC | static | a `@Page`'s trailing-slash spelling is required but not documented |
| SE-static-02 | OVERSPEC | static | `.024` matches the first-party error text (C6) |
| SE-lifecycle-01 | GAP | lifecycle | a second app on a taken port is untested (B19) |
| SE-lifecycle-02 | GAP | lifecycle | process listener leaks across restarts are untested (B16) |
| SE-harness-01 | WRONG-REASON (hypothesis) | harness | eight harness scenarios passed on the bare skeleton |

## 7. Mutation probes and coverage by conformance

_Open (WP-14)._

## 8. Not evaluated

_Open (WP-15)._
