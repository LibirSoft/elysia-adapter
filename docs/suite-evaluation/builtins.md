# Area: `builtins`

Owner: stage 7 (WP-12); `.003` in WP-13.

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 11 | 11 | 0 | 0 | 0 |

- `.001`, `.002`, `.004`-`.007` (CORS) and `.010`-`.013` (rate limiter) pass.
- `.003` (SSE behind CORS) passes since the streaming and built-ins stages were merged (WP-13), with no code change:
  the CORS middleware stages its headers through `setResponseHeader` (`set.headers`) before `next()`, and Elysia's
  stream handler applies `set.headers` to the streamed response (B37), next to the SSE headers the handler glue
  copies from the stream placeholder. On the stage 7 branch alone it failed `Expected: 200` / `Received: 500`
  because `streamSSE` was still the skeleton.
- `P1.smoke.004` (same CORS class, route-level) passes; see "Shared-file edits".

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| CORS and rate limiting as built-ins | E1 (on the stage 2 bridge) | none of their own: both are Asena middlewares written against `AsenaContext` (`req.headers`, `setResponseHeader`, `appendResponseHeader`, `getRequestIp`) and run on the `derive` / `onAfterHandle` bridge | none beyond the bridge | - | `@elysiajs/cors` or another plugin dependency |
| a preflight short-circuit carries the headers staged before it | E1 | the middleware returns a bare `new Response(null, { status: 204 })`; the bridge hands it to `status(...)` and Elysia merges `set.headers` into it (B25) | none | - (`test/unit/middlewares/cors.test.ts`: "keeps an earlier middleware's staged header on the preflight answer") | building the 204 from a header snapshot of our own |
| a global preflight for a method or path with no route | E1 (on the stage 2 bridge) | Elysia raises `NOT_FOUND`; the `onError` hook drives the global middlewares (B23) and the CORS short-circuit answers 204 | none beyond the error glue | - (`cors.test.ts`: "answers a preflight for a path with no route when it is global") | an adapter-owned `OPTIONS /*` route |
| CORS headers on a streamed (SSE) answer | E1 (on the bridge) | `set.headers` staged before the generator is returned is applied by Elysia's stream handler (B37) | none beyond the stream placeholder of `streaming.md` | - | - |
| a 429 never runs the handler | E1 (on the bridge) | the short-circuit `Response` ends the `derive` chain | none | - | - |
| the default rate-limit key is the client IP | E1 | `context.server.requestIP` through `getRequestIp()` (stage 2) | `'unknown'` when there is none (unix socket) | - | - |

## Decisions the contract leaves open

The README fixes only the option names (`ConformanceCorsOptions`, `ConformanceRateLimiterOptions`). Everything below
was decided here and is pinned by `test/unit/middlewares/*.test.ts`:

| Behaviour | Decision |
| --- | --- |
| what is a preflight | `OPTIONS` with `Origin` **and** `Access-Control-Request-Method`; a bare `OPTIONS` reaches its handler with the CORS headers (Fetch standard) |
| CORS defaults | `origin` `'*'`; `methods` `GET, HEAD, PUT, PATCH, POST, DELETE`; `allowedHeaders` reflects the preflight's `Access-Control-Request-Headers`; no `Expose-Headers`, no `Max-Age`, no credentials |
| a refused origin | a normal answer (204 for a preflight) without CORS headers, never a 403 |
| `Vary` | `Vary: Origin` is appended whenever the origin is not the literal `'*'`, refusals included |
| `credentials` with `'*'` | the literal `*` is kept (fail closed, as ergenecore and hono-adapter do): browsers refuse `*` with credentials; echoing the origin would let any site send credentialed requests and read the answers (CWE-942) |
| rate-limit defaults | `capacity` 100, `refillRate` 10 tokens per second, key = client IP or `'unknown'` |
| `X-RateLimit-Limit` | the bucket capacity; `X-RateLimit-Remaining` the whole tokens left after the request |
| a rejection | 429 `Too Many Requests` with both headers and `Retry-After` (seconds, omitted when `refillRate` is 0) |
| memory | past 10 000 keys, refilled-to-capacity buckets are dropped first (lossless), then the least recently used |
| invalid options | `capacity <= 0` or not finite, `refillRate < 0` or not finite: the constructor throws |

## First-failure log

No scenario failed after the first honest implementation: the ten WP-12 ids and `P1.smoke.004` passed on the first
run of the area. Ladder note: the scenario and fixture source (`src/areas/builtins/scenarios.ts`,
`fixtures/neutral.ts`) was read before writing the middlewares (L4), because the README gives option names only;
the first-party CORS and rate-limiter classes were read for their option semantics (L5,
`hono-adapter .../lib/middlewares/CorsMiddleware.ts`, `ergenecore .../lib/middlewares/RateLimiterMiddleware.ts`).
Two of their choices were not taken: hono's "every `OPTIONS` with an `Origin` is a preflight" and ergenecore's
`X-RateLimit-Limit = refillRate * 60` (SE-builtins-02).

## Mutation probes (stage 7, local, restored with `git checkout`)

| Mutation | Builtins + smoke areas | `test/unit/middlewares` |
| --- | --- | --- |
| M23 any origin echoed despite an allow-list | caught by `P1.builtins.005` | caught (2 tests) |
| M24 `keyGenerator` ignored (default IP key used) | **not caught**, 10 pass | caught: "keeps one bucket per key" |
| `X-RateLimit-Limit` = `refillRate * 60` instead of the capacity (applied with M24) | **not caught** | caught: "uses the defaults", "answers 429 with the limit headers" |
| every `OPTIONS` with an `Origin` treated as a preflight | **not caught**, 13 pass | caught: "treats an OPTIONS without Access-Control-Request-Method as an actual request" |

## Findings

### SE-builtins-01 (GAP)

- Observation: no scenario tells two rate-limit keys apart. Every rate-limiter scenario passes a constant
  `keyGenerator` and sends all requests from one client, so a limiter that ignores `keyGenerator` (one bucket for
  all, or the IP key) passes all four.
- Evidence: mutation probe M24 above (10 pass with the mutation); `dist/areas/builtins/scenarios.js`, `.010`-`.013`
  all use `keyGenerator: () => '<constant>'`; `test/unit/middlewares/rate-limiter.test.ts` "keeps one bucket per key".
- Why it matters to a third-party author: `keyGenerator` is one of the three options the README names; the suite
  gives no signal when it is dropped in the factory's translation.
- Proposed change: `P1.builtins.014` - `keyGenerator: (ctx) => ctx.req.headers.get('x-key')`, capacity 1, refill 0;
  `a`, `a`, `b` answer `200, 429, 200`.
- Status: confirmed (probe only; no bug was present in this adapter).

### SE-builtins-02 (DOC)

- Observation: the README does not say what `X-RateLimit-Limit` reports, nor that `refillRate` is tokens per second.
  `.011` and `.012` pick `refillRate = capacity / 60`, so both the capacity and a per-minute rate
  (`refillRate * 60`, ergenecore's choice) produce the expected value. The unit of `refillRate` is recoverable only
  from `.013`'s `refillIntervalMs = 1000 / refillRate`.
- Evidence: probe "`X-RateLimit-Limit` = `refillRate * 60`" above, not caught; `dist/areas/builtins/scenarios.js`
  (`.011`, `.012`, `.013`).
- Why it matters: two first-party adapters may already disagree on a header the suite claims to check "exactly";
  a third party cannot tell which reading is meant.
- Proposed change: document both in `ConformanceRateLimiterOptions`, and make `.011` use a `refillRate` whose
  per-minute value differs from the capacity (for example capacity 3, `refillRate` 1).
- Status: confirmed.

### SE-builtins-03 (GAP)

- Observation: what counts as a preflight is unpinned. The CORS fixture registers an `@Options('/hello')` handler
  that answers `{ reachedHandler: true }`, but no scenario sends a bare `OPTIONS` (no
  `Access-Control-Request-Method`) to it. Also unpinned: the CORS defaults, `exposedHeaders`, `maxAge`, `Vary: Origin`
  with an allow-list, and `credentials` combined with `origin: '*'` (where `*` is invalid for browsers).
- Evidence: the preflight mutation above (13 pass); `dist/areas/builtins/fixtures/neutral.js` (`preflight` handler
  never requested); `test/unit/middlewares/cors.test.ts` pins each behaviour for this adapter.
- Why it matters: the fixture suggests the suite meant to check that a bare `OPTIONS` reaches its handler; without the
  scenario, an adapter that answers every `OPTIONS` with 204 hides application `OPTIONS` routes and still passes.
- Proposed change: `P1.builtins.008` - `OPTIONS /builtins-cors/hello` with only `Origin` answers 200
  `{ reachedHandler: true }` with `access-control-allow-origin`; `P1.builtins.009` - an allow-list answer carries
  `Vary: Origin`.
- Status: confirmed (probe only; no bug was present in this adapter).

## Shared-file edits

- `test/ledger/smoke.json`: `P1.smoke.004` moved from `pending` (WP-12) to `pass`, as the ownership table assigns to
  stage 7. `docs/suite-evaluation/smoke.md` was brought up to date in WP-13.
- The rows of the Elysia-first log above were merged into `docs/suite-evaluation/elysia-first.md` in WP-15.
- WP-13: `test/ledger/builtins.json` moved `P1.builtins.003` from `pending` to `pass` with no code change, and the
  ledger to phase `final`.
