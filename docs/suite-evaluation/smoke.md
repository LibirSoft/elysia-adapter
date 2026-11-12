# Area: `smoke`

Owner: stage 1 (WP-02); `.003` in WP-05, `.004` in WP-12.

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 4 | 1 | 1 | 0 | 2 |

- `P1.smoke.001` passes on the skeleton (handler glue on `app.route`, served by `app.listen()`).
- `P1.smoke.002` is skipped with `[cap:optional.zodValidator]`.
- `P1.smoke.003` is pending under WP-05: the skeleton never calls the application's `onError`, so the
  scenario reads the adapter default 500 instead of 418.
- `P1.smoke.004` is pending under WP-12: the skeleton queues global middlewares but has no bridge yet, so the CORS
  middleware never runs and `access-control-allow-origin` is absent.

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue |
| --- | --- | --- | --- |
| a controller route answers | E1 | `app.route(METHOD, path, glue)`, the handler's `Response` returned to Elysia | wrapper construction |

## First-failure log

Filled when the pending scenarios are implemented.

## Findings

No findings yet.
