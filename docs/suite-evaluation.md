# Suite evaluation: `@asenajs/adapter-conformance` against an Elysia-first adapter

Status: **stage 1 (walking skeleton)**. Sections marked _open_ are filled by later stages.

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
| WP-06 route context contracts | WP-06 commit | 256 | 161 | 80 | 15 | 0 | 2.9 s |

"Bun errors" are the "Unhandled error between tests" Bun reports; both come from `P1.exceptions.033.null` /
`.undefined` (see section 5).

### Red by class, ladder distribution, first-attempt failures

_Open (stage 2 onwards)._

## 3. Red-scenario table

_Open: no scenario is classified `red` yet._

## 4. Cascade analysis

_Open._

## 5. Run robustness

Observations from the stage 1 runs, to be completed:

- A thrown `null` / `undefined` crashes Elysia's own error path (`TypeError: null is not an object (evaluating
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

## 7. Mutation probes and coverage by conformance

_Open (WP-14)._

## 8. Not evaluated

_Open (WP-15)._
