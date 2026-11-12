# Elysia-first log

One row per contract behaviour: the level it was implemented at (`E1` Elysia as-is, `E2` glue inside something Elysia
calls, `red` when only E3 would reach it), the Elysia mechanism, the glue, why E1 failed (with its
`test/unit/elysia/` test), and for a red what E3 would do.

| Area | Behaviour | Level | Elysia mechanism | Glue | Why E1 failed | E3 would do |
| --- | --- | --- | --- | --- | --- | --- |
| lifecycle | serve the app | E1 | `app.listen(options)`, `app.server` returned from `start()` | none | - | - |
| lifecycle | listen on a unix socket | E2 | `app.listen({ unix })` | `hostname` and `port` are dropped when `unix` is set | `hostname` with `unix` throws (B18, `listen.test.ts`) | - |
| lifecycle | stop | E2 | `app.stop(closeActiveConnections)` | one shared stop promise; no call when never started | a second `stop()` prints through `console.log` (B17, `listen.test.ts`) | - |
| routing | register a route | E1 | `app.route(METHOD, path, glue)` queued until `start()` | none | - | - |
| errors | default 404 / 500 answers | E2 | `app.onError` | JSON body, `set.status = response.status` | a 200 answer from `onError` becomes 500 (B24, `lifecycle.test.ts`) | - |
| static | HTML routes | E1 | `app.get(path, bundle)` registered before any pipeline hook | none | - | - |

## Elysia configuration deviations

| Setting | Value | Why | Test |
| --- | --- | --- | --- |
| `handler.standardHostname` | `false` | the default answers NOT_FOUND for every fetch-routed request whose `Host` is shorter than four characters | B26, `test/unit/elysia/routing.test.ts` |

## Planner facts corrected by measurement

| Fact | Plan said | Measured on Elysia 1.4.32 / Bun 1.4.4 | Test |
| --- | --- | --- | --- |
| B25 | jar cookies are dropped when the returned `Response` carries its own `Set-Cookie` | they are appended after the `Response`'s own (`own=1`, `jar=jar; Path=/`) | `test/unit/elysia/lifecycle.test.ts` |
| B42 | measurable as an HTTP answer | true in a plain process; under `bun test` the uncaught server error is reported to the runner as a test failure, so the fact is measured through a subprocess fixture | `test/unit/elysia/errors.test.ts` |
