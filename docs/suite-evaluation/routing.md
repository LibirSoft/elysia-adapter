# Area: `routing`

Owner: stage 2 (WP-03 `.012`, WP-04 `.070`-`.071`, WP-05 `.050`-`.051`).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 26 | 25 | 0 | 1 | 0 |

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

### SE-routing-02 (WRONG-REASON, seed C7)

- Observation: a double decode turns `P1.routing.012` green. Mutation probe M06 (`getParam` runs
  `decodeURIComponent` over what Elysia delivers) made `.012` pass and failed no other scenario, although it answers
  `A` for `%2541` (a literal `%41`) and throws on a value that decodes to a lone `%`. The fix the scenario invites is
  the bug the plan classes as E3.
- Evidence: `docs/suite-evaluation.md` section 7 (M06: "red passed: P1.routing.012", no regression);
  `test/unit/context/context.test.ts` ("getParam answers what Elysia delivers for encoded values") catches it.
- Why it matters: an author on a framework that preserves `%2F` is pushed by the only red in the area towards a
  change that corrupts other parameters, and the suite then reports the area fully green.
- Proposed change: the `%2541` -> `%41` case of SE-routing-01, in the same scenario.
- Status: confirmed.

### SE-routing-03 (GAP)

- Observation: no scenario sends a short `Host`. With Elysia's default `standardHostname`, every request routed through
  `fetch` (wildcards, custom methods, WebSocket upgrades, unmatched paths) answers `NOT_FOUND` when the `Host` is shorter
  than four characters (B26), while plain paths still work through Bun's native router. Mutation probe M31 (the
  deviation removed) left the whole conformance run unchanged.
- Evidence: M31 in `docs/suite-evaluation.md` section 7; `test/unit/elysia/routing.test.ts` (B26, plain Elysia);
  `test/unit/lifecycle/lifecycle.test.ts` ("routes fetch-routed requests whose Host is shorter than four characters"),
  added in stage 8 after the probe showed that nothing guarded the adapter's setting. Every raw-socket helper of the
  suite writes `Host: localhost` (`dist/areas/context/raw.js:9`, `dist/areas/lifecycle/scenarios.js:98`).
- Why it matters: `Host: x` or an IP-less internal name is legal HTTP; the failure is invisible to a test client that
  always sends `localhost`.
- Proposed change: `P1.routing.027`, a raw-socket `GET /wild/a` with `Host: x` against the wildcard fixture; expect the
  wildcard handler's answer.
- Status: confirmed.

### SE-routing-04 (GAP, seed C10)

- Observation: the descriptor's divergence flag `routing.unslashedPathIsServed` exists, but no Part 1 scenario
  registers a route or prefix without a leading slash, so a third-party adapter is never checked for it. This adapter
  adds the slash (`normalizeLeadingSlash` in `lib/ElysiaAdapter.ts`), untested by the suite.
- Evidence: `grep -rn unslashed dist/areas` finds nothing; the flag is only in `dist/capabilities.js` and
  `dist/descriptor.d.ts`.
- Why it matters to a third-party author: the descriptor asks the author to declare a behaviour that nothing then
  checks, so a wrong declaration (or a router that silently drops `@Controller('plain')` routes) passes.
- Proposed change: a scenario with `@Controller('plain')` asserting `/plain/y` answers, gated by the divergence flag.
- Status: confirmed.
