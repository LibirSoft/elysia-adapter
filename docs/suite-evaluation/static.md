# Area: `static`

Owner: stage 2 (WP-07, section "HTML routes", `.020`-`.024`); stage 4 (WP-09, the other ids).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 21 | 3 | 0 | 2 | 16 |

Pending: `.001`-`.008`, `.010`-`.017` under WP-09.

## HTML routes

### Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| a `@Page` is served as HTML | E1 | `app.get(path, bundle)` registered before any pipeline hook, so Bun serves it natively (B30) | none | - | - |
| an HTML route bypasses global middlewares | E1 | the native route never reaches Elysia's lifecycle | none | - | - |
| collision with an API or WebSocket route fails the boot | E2 | - | `start()` compares the HTML paths with the API and WebSocket paths, trailing slash ignored, and throws `HTML route collision: <path> ...` | - | - |
| the trailing-slash spelling of a page | red | `app.get` serves the bundle only on its exact path; `/page/` reaches Elysia's router and answers `200 {}` as JSON; registering `/page/` too overwrites the bundle (B30) | - | `test/unit/elysia/html.test.ts`, `test/unit/lifecycle/lifecycle.test.ts` | answer `/page/` from a handler that reads the bundle, or hand Bun a `routes` table of our own |

### First-failure log

| Scenario id | Failure message as printed (trimmed) | Actual cause in the adapter | Ladder level | Note |
| --- | --- | --- | --- | --- |
| `P1.static.021` | `Expected to contain: "<h1>Asena Test</h1>"` / `Received: "{}"` | Elysia answers the slash spelling from its own router | L1 (with B30) | red |
| `P1.static.022` | the same, for `/ui-inherited/home/` | same cause | L1 | red, cascade of `.021` |
| `P1.static.024` | `expect(bootError).toBeInstanceOf(Error)` before WP-07 | no collision check yet | L1 | fixed in WP-07 |

### Findings

#### SE-static-01 (OVERSPEC)

- Observation: `.021` and `.022` require a `@Page` to answer its trailing-slash spelling. `registerHTMLRoute`'s doc
  comment says the route is "served directly by Bun.serve()" and nothing about a second spelling.
- Evidence: `test/unit/elysia/html.test.ts` ("[B30] ..."); `dist/areas/static/scenarios.js:501` and `:520`.
- Why it matters: an adapter that hands the bundle to its framework's native HTML support gets exactly the
  framework's path rule; the second spelling needs the adapter to bypass that support.
- Proposed change: state the rule in `registerHTMLRoute`'s doc comment, or make `.022` request only the canonical
  spelling so that its inheritance check does not fail on `.021`'s cause.
- Status: confirmed.

#### SE-static-02 (OVERSPEC, seed C6)

- Observation: `.024` matches the boot error text `/HTML route collision/`. The phrase is the first-party adapters'
  message; the contract does not name it. This adapter adopted it.
- Evidence: `dist/areas/static/scenarios.js` (`P1.static.024`).
- Proposed change: document the message in `registerHTMLRoute`'s doc comment, or assert only that the boot fails and
  names the path.
- Status: confirmed.

## Static files

Filled by WP-09 (stage 4).
