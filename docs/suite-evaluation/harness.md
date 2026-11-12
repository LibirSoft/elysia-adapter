# Area: `harness`

Owner: stage 2 (WP-07; `.020` in WP-11).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 10 | 9 | 1 | 0 | 0 |

`P1.harness.011` is skipped with `[cap:optional.zodValidator]`; `.020` (a WebSocket over the unix socket) passes since
WP-11 (`websocket.md`).

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue |
| --- | --- | --- | --- |
| core's `createTestApp` / `createWebTest` with `dispatch: 'socket'` | E2 | `app.listen({ unix })` (B18) | `hostname` / `port` dropped when `unix` is set (see `lifecycle.md`) |
| a WebSocket over the harness's unix socket (`.020`) | E1 | `.ws()` upgrade over `ws+unix://` (B18, B39) | none beyond `websocket.md` |

## First-failure log

None: the eight harness scenarios in stage 2's scope passed on the walking skeleton and kept passing through WP-03 to
WP-07; `.020` passed on the first full run of the WebSocket stage.

## Findings

### SE-harness-01 (WRONG-REASON)

- Observation: `.001`-`.004`, `.010`, `.012`, `.013` and `.030` passed on the stage 1 skeleton, before the adapter had
  a middleware bridge, an error glue or a context surface beyond `send`, `getParam` and `getBody`. They exercise core's
  harness wiring more than the adapter.
- Evidence: the stage 1 baseline (`docs/suite-evaluation.md`, history table) shows them passing at `7bd1afb`.
- WP-14: of the 36 mutation probes M01-M36 and the extra probe X01, only M28 (`hostname` passed with `unix`) failed a
  harness scenario, and that was `.020`, the only one that uses `dispatch: 'socket'`
  (`dist/areas/harness/scenarios.js:273-280`). None of the eight changed under any probe. They catch what breaks every
  scenario (no route served at all), not a harness-specific adapter behaviour.
- Why it matters to a third-party author: the harness pass count suggests eight adapter behaviours are verified when
  they say little beyond "routes are served"; an author reading the scoreboard overestimates the adapter's coverage.
- Proposed change: none needed for coverage (the other areas carry the adapter behaviour); the README could say that
  the harness area checks core's harness wiring on top of the adapter.
- Status: confirmed for the probes run (WRONG-REASON in the sense that the scenarios name the harness, which is core's).
