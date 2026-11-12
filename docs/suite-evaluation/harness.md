# Area: `harness`

Owner: stage 2 (WP-07; `.020` in WP-11).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 10 | 8 | 1 | 0 | 1 |

`P1.harness.011` is skipped with `[cap:optional.zodValidator]`; `.020` (a WebSocket over the unix socket) is pending
under WP-11.

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue |
| --- | --- | --- | --- |
| core's `createTestApp` / `createWebTest` with `dispatch: 'socket'` | E2 | `app.listen({ unix })` (B18) | `hostname` / `port` dropped when `unix` is set (see `lifecycle.md`) |

## First-failure log

None: the eight harness scenarios in stage 2's scope passed on the walking skeleton and kept passing through WP-03 to
WP-07.

## Findings

### SE-harness-01 (WRONG-REASON, hypothesis)

- Observation: `.001`-`.004`, `.010`, `.012`, `.013` and `.030` passed on the stage 1 skeleton, before the adapter had
  a middleware bridge, an error glue or a context surface beyond `send`, `getParam` and `getBody`. They exercise core's
  harness wiring more than the adapter.
- Evidence: the stage 1 baseline (`docs/suite-evaluation.md`, history table) shows them passing at `7bd1afb`.
- Proposed change: none until WP-14's mutation probes say which adapter behaviour, if any, these scenarios catch.
- Status: hypothesis.
