# Area: `lifecycle`

Owner: stage 2 (WP-07).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 17 | 17 | 0 | 0 | 0 |

`.030` passed once `getValue` existed (WP-03: the fixture's route reads a value), `.020` once the error glue called
the application's `onError` (WP-05).

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| serve the app, port 0 | E1 | `app.listen(options)`; `app.server` returned from `start()` (B14) | none | - | - |
| `serveOptions` (sync or async) | E2 | listen options are spread after Elysia's defaults (B14) | the provider is awaited in `start()`; `port` falls back to `setPort` | - | - |
| unix socket | E2 | `app.listen({ unix })` (B18) | `hostname` and `port` are dropped when `unix` is set | `hostname` with `unix` throws (B18, `test/unit/elysia/listen.test.ts`) | - |
| stop | E2 | `app.stop(closeActiveConnections)` (B17) | one shared stop promise; no call when never started; the WebSocket adapter's `shutdown()` first, on every stop | a second `stop()` prints through `console.log` (B17) | - |
| HTML routes | E1 | `app.get(path, bundle)` registered before any pipeline hook (B30) | boot-time collision check against API and WebSocket paths (trailing slash ignored) | - | - |
| a second adapter on a taken port | E1 (pinned) | `reusePort: true` (B19) | none: Elysia's default kept; `serveOptions.reusePort: false` restores the failure | - | - |
| `beforeExit` listeners | E1 (pinned) | `listen()` adds one per call and never removes it (B16) | none | - | - |

## Seams for stages 3-7

`start()` calls them; each fails loudly with its work order until its stage lands (`test/unit/lifecycle/seams.test.ts`).

| Seam | Called from | Filled by |
| --- | --- | --- |
| `prepareLegacyValidator(validator, { cache, routeLabel, logger })` -> `{ schemas, perRequest?, translate }` (`lib/validation/index.ts`) | `mountRoute`: the schemas go into the route options, `perRequest` becomes a `derive` hook after the middlewares, `translate` joins the error glue's translators | WP-08 |
| `createStaticHandler(staticServe, deps)` -> handler glue (`lib/static/index.ts`) | `mountRoute` when `route.staticServe` is set | WP-09 |
| `createStream(kind, callback, onError, { request })` -> placeholder `Response`; `takeStream(value)` -> generator or `undefined` (`lib/stream/index.ts`) | the wrapper's `stream` / `streamText` / `streamSSE`; the handler glue returns the generator, copies the placeholder's status and headers to `set`, and keeps the placeholder as `res` for middlewares after `next()` | WP-10 |
| `ElysiaWebsocketAdapter.prepareWebSocket`, `mount(app, routes, deps)`, `listenOptions()`, `startWebsocket(server)`, `shutdown()` | `start()` when a WebSocket route is registered; `shutdown()` on every `stop()` | WP-11 |
| `CorsMiddleware`, `RateLimiterMiddleware` | descriptor `builtins` | WP-12 |

`deps` (`FeatureDeps`, `lib/pipeline/deps.ts`) carries the logger, `wrapperOf(context)` and `entryHooks(middlewares)`
(the bridge's entry hooks for a route's or an upgrade's middlewares), so the feature stages need not open
`lib/ElysiaAdapter.ts`, `lib/ElysiaContextWrapper.ts` or `lib/pipeline/*`.

## First-failure log

No lifecycle scenario failed after its behaviour was implemented.

## Findings

### SE-lifecycle-01 (GAP)

- Observation: no scenario starts a second adapter on a port already in use. With Elysia's default `reusePort: true`
  the second `listen()` succeeds silently and both servers share the port (B19).
- Evidence: `test/unit/lifecycle/lifecycle.test.ts` ("starts a second adapter on a taken port").
- Why it matters to a third-party author: a deploy that starts the new process before the old one has stopped, or a
  second instance started by mistake, serves half the traffic from stale code with no error anywhere; whether the
  adapter must fail loudly is something the author cannot learn from the suite.
- Proposed change: a lifecycle scenario that boots two apps on one explicit port and states which outcome the contract
  wants (an error, or documented sharing).
- Status: confirmed.

### SE-lifecycle-02 (GAP)

- Observation: no scenario counts process-level listeners across start / stop cycles; Elysia's `listen()` leaks one
  `beforeExit` listener per call (B16).
- Evidence: `test/unit/elysia/listen-leak.test.ts`, `test/unit/lifecycle/lifecycle.test.ts`.
- Why it matters to a third-party author: test suites and hot reload restart the app many times in one process; a
  leaked listener per start ends in Node's `MaxListenersExceededWarning` and keeps each stopped app reachable from
  `process`, and the conformance run itself (one app per scenario) never reports it.
- Proposed change: a lifecycle scenario that restarts an app N times and compares `process.listenerCount` for
  `beforeExit`, `exit`, `SIGINT`, `SIGTERM`.
- Status: confirmed.

### SE-lifecycle-03 (GAP)

- Observation: `P1.lifecycle.042` stops twice, sequentially and concurrently, and checks only that the port is free.
  Mutation probe M34 (a stop of an app that is not running reaches Elysia's `app.stop()`, which prints
  `Elysia isn't running ...` and a stack through `console.log`, B17) changed no conformance outcome.
- Evidence: M34 in `docs/suite-evaluation.md` section 7; `dist/areas/lifecycle/scenarios.js:389-396`;
  `test/unit/lifecycle/lifecycle.test.ts` ("prints nothing for stop() before start() and for a second stop() (B17)").
- Why it matters to a third-party author: a second `stop()` is common (a signal handler plus a test teardown), and a
  framework that prints a stack for it fills production logs with a false error the suite calls a pass.
- Proposed change: spy on `console.log` / `console.error` in `.042` and expect no call.
- Status: confirmed.

### SE-lifecycle-04 (DOC, seed C13)

- Observation: the lifecycle area hands core a `Proxy` around the adapter (`recordCalls`). An adapter class with ES
  `#private` members fails there (a `Proxy` receiver has no private slots) for a reason the README does not mention;
  it lists `recordCalls` only among the helpers.
- Evidence: `dist/areas/lifecycle/scenarios.js` (`recordCalls`); README line 207. Not encountered: this adapter has
  no `#private` member (plan rule 10).
- Why it matters to a third-party author: `#private` is the idiomatic choice in modern TypeScript, and the resulting
  `TypeError` ("Cannot read private member") points at the adapter's own code, not at the suite's `Proxy`.
- Proposed change: one README line: "the lifecycle area wraps the adapter in a `Proxy`; do not use `#private`".
- Status: confirmed (from the sources).

### SE-lifecycle-05 (GAP, DOC, seed C12)

- Observation: `attachDevtools` is an optional contract member with neither a capability flag nor a scenario
  (`grep -rn attachDevtools dist` finds nothing). This adapter does not implement it (plan Q5).
- Evidence: `attachDevtools?(bus)` in `@asenajs/asena` `dist/lib/adapter/AsenaAdapter.d.ts:139`, called from
  `AsenaServer`; no match in the conformance package's `dist/`; no match in this repo's `lib/`.
- Why it matters to a third-party author: an optional member with no flag and no scenario leaves open whether a
  conforming adapter must implement it; an author either skips it without knowing what breaks, or implements it
  with nothing to check against.
- Proposed change: an `optional.devtools` flag with one scenario, or a README line saying it is out of scope.
- Status: confirmed.
