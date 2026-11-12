# Area: `exceptions`

Owner: stage 2 (WP-05; the six scenarios that involve a contract validation failure need WP-06).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 39 | 38 | 1 | 0 | 0 |

`P1.exceptions.014` is skipped with `[cap:optional.zodValidator]`. `.005`, `.010`, `.015`, `.016`, `.022` and `.030`
(a contract failure reaching `@Catch`) passed once WP-06 translated Elysia's `ValidationError` into core's
`ContractValidationError`.

## Elysia-first log

The rows of `errors.md` apply: core hands the adapter one `ErrorHandler` (the `@Catch` chain, then the deprecated
`@Config.onError`) and one `NotFoundHandler` (`@NotFound`, then `@Config.onNotFound`); the error glue calls them.

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| `@NotFound` with `{ path, method }` | E2 | Elysia's `NOT_FOUND` in `onError` for unmatched paths and method misses (B6, B23) | `{ path: context.path, method: request.method.toUpperCase() }`; a decline or a throw gets the default 404; only a `NotFoundError` instance counts as not-found, because Elysia's `code` is copied from any thrown value's own `code`, so an application error carrying `code: 'NOT_FOUND'` goes to `@Catch` | - | - |
| global middlewares around a not-found answer | E2 | as above | the glue drives the global entry hooks, then answers, then unwinds | no `derive` runs for an unmatched request (B23) | - |
| thrown non-`Error` values reach `@Catch()` unchanged | E1 / E2 | `onError` receives every non-nullish value unchanged (B7, `test/unit/elysia/errors-thrown.test.ts`) | carrier error for `null` / `undefined` | Elysia crashes on a nullish throw (B42) | - |

## First-failure log

| Scenario id | Failure message as printed (trimmed) | Actual cause in the adapter | Ladder level | Note |
| --- | --- | --- | --- | --- |
| `P1.exceptions.001`-`.004` and the other answering scenarios | `Expected: 422` / `Received: 500` | same cause as `SE-errors-01` (optional `logger.debug` called) | L1 plus a debug print | fixed |
| `P1.exceptions.026` | `["debug"]` expected, `["debug", "debug"]` received | the adapter logged at debug when the application answered; core already logs a `@Catch` answer at debug (`PrepareExceptionHandlerService`) | L1 for the symptom, core source for the cause | fixed: the adapter writes nothing when the application answers |

`P1.exceptions.033.null` / `.undefined`, which crashed the run with two Bun "unhandled error between tests" in stage 1,
pass through the carrier error; the run now reports no Bun errors.

## Findings

### SE-exceptions-01 (DOC)

- Observation: who writes the debug line when a `@Catch` answers is not stated anywhere an adapter author reads.
  `P1.exceptions.026` requires exactly one debug entry; core writes it, so an adapter that also logs fails.
- Evidence: `dist/areas/exceptions/scenarios.js:525`; `@asenajs/asena` `PrepareExceptionHandlerService`
  (`this.logger.debug?.('@Catch handler ... answered:', error)`).
- Why it matters to a third-party author: logging an answered error is a natural adapter choice, and the red it causes
  (`["debug", "debug"]`) is resolved only by reading core's source.
- Proposed change: one README line under the exceptions area: "core logs a `@Catch` answer at debug; the adapter
  logs only when it answers itself".
- Status: confirmed.

### SE-exceptions-02 (positive note, seed C9)

- Observation: `P1.exceptions.033.null` / `.undefined` catch Elysia's nullish-throw crash, and the failure is readable:
  the scenario names the thrown kind in its title and times out with its own label instead of hanging the run.
- Evidence: stage 1 baseline (two Bun "unhandled error between tests" attributed to these scenarios, history table in
  `docs/suite-evaluation.md`); mutation probe M36 (nullish throws no longer carried) fails exactly these two
  scenarios and nothing after them.
- Why it matters to a third-party author: a framework that crashes on `throw null` is common, and these scenarios
  name it at L1 instead of leaving a stray process error.
- Proposed change: none; kept as a model for other areas' failure output.
- Status: confirmed.

### SE-exceptions-03 (GAP)

- Observation: no scenario makes a not-found handler throw. This adapter logs and answers the default 404; the branch
  never runs under the conformance run (`lib/pipeline/errorGlue.ts` lines 79-80 uncovered), and an adapter that let the
  throw escape the hook would reach Bun's error page (B42) unnoticed.
- Evidence: coverage table in `docs/suite-evaluation.md` section 7; `test/unit/errors/errors.test.ts` covers it.
- Why it matters to a third-party author: a `@NotFound` handler runs on every stray request, bots included; if its
  throw escapes, every such request gets the framework's own error page (with a stack in development) instead of a
  404.
- Proposed change: a `@NotFound` handler that throws; expect the default 404 and one error log entry.
- Status: confirmed.
