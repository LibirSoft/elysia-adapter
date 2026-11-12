# Area: `smoke`

Owner: stage 1 (WP-02); `.003` in WP-05, `.004` in WP-12.

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 4 | 2 | 1 | 0 | 1 |

- `P1.smoke.001` passes on the skeleton (handler glue on `app.route`, served by `app.listen()`).
- `P1.smoke.002` is skipped with `[cap:optional.zodValidator]`.
- `P1.smoke.003` passes since WP-05: the error glue calls the application's `onError` and answers with its 418.
- `P1.smoke.004` is pending under WP-12: the CORS middleware is a skeleton that throws.

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue |
| --- | --- | --- | --- |
| a controller route answers | E1 | `app.route(METHOD, path, glue)`, the handler's `Response` returned to Elysia | wrapper construction |
| a `@Config` `onError` answers | E2 | `app.onError` | see `errors.md` |

## First-failure log

| Scenario id | Failure message as printed (trimmed) | Actual cause in the adapter | Ladder level | Note |
| --- | --- | --- | --- | --- |
| `P1.smoke.003` | `Expected: 418` / `Received: 500` | the optional `logger.debug` call of `SE-errors-01` | L1 plus a debug print | fixed in WP-05 |

## Findings

No findings of its own; see `SE-errors-01`.
