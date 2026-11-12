# Area: `routing`

Owner: stage 2 (WP-03 `.012`, WP-04 `.070`-`.071`, WP-05 `.050`-`.051`).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 26 | 23 | 0 | 1 | 2 |

`.070` / `.071` (route pattern after `next()`, none on an unmatched request) passed once the bridge was in: the
wrapper's `routePattern` reads `context.route`, which Elysia leaves unset on the not-found context (B23).

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| path parameters | E1 / red | `context.params` under `listen()` (B27) | none | `%2F` stays encoded (`test/unit/elysia/routing.test.ts`, B27) | decode `%2F` in the adapter, which cannot tell it from `%252F` after Bun decoded once |

## First-failure log

| Scenario id | Failure message as printed (trimmed) | Actual cause in the adapter | Ladder level | Note |
| --- | --- | --- | --- | --- |
| `P1.routing.012` | `- "id": "a/b",` / `+ "id": "a%2Fb",` | Elysia's `preserveEncodedSlashes` | L1 | red |

## Findings

### SE-routing-01 (ELYSIA-LIMIT)

- Observation: `P1.routing.012` expects `a%2Fb` to arrive as `a/b`; Elysia keeps `%2F` encoded in a path parameter.
- Evidence: `test/unit/elysia/routing.test.ts` ("[B27] ..."), `test/unit/context/context.test.ts` ("getParam answers
  what Elysia delivers for encoded values"). `AsenaContext.getParam` says it "returns the actual ID value", which the
  scenario reads as decoded.
- Why it matters: a framework that preserves encoded slashes on purpose (to keep them apart from path separators)
  is red here; the scenario never probes the double decode (`%2541`) that a naive fix would introduce (seed C7).
- Proposed change: state the decoding rule in the `getParam` doc comment, and add `%2541` -> `%41` to the scenario so
  a double decode is caught as well.
- Status: confirmed.
