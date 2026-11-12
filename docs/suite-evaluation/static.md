# Area: `static`

Owner: stage 2 (WP-07, section "HTML routes", `.020`-`.024`); stage 4 (WP-09, the other ids).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 21 | 19 | 0 | 2 | 0 |

The two reds are the HTML trailing-slash ids `.021` / `.022` (SE-static-01). Every static-file id passes.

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
| `P1.static.022` | the same, for `/ui-inherited/home/` | same cause | L1 (with B30) | red, cascade of `.021` |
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
- Why it matters to a third-party author: an adapter that detects the collision correctly but words its error
  differently is red, and the only way to the expected text is a first-party adapter's source.
- Proposed change: document the message in `registerHTMLRoute`'s doc comment, or assert only that the boot fails and
  names the path.
- Status: confirmed.

## Static files

### Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| a found file is served with its content type | E1 | the route handler returns `file(path)`; Elysia types it by extension (B38) | - | - | - |
| a missing file answers the application's not-found chain | E2 | `throw new NotFoundError()` from the route handler reaches the `onError` hook as `NOT_FOUND`, with `context.route` kept (B38) | `stat()` before `file()`: only a regular file is served, a directory or a missing path is a miss | `file()` of a missing path skips `onError` and ends in Bun's 500 HTML page (`test/unit/elysia/file.test.ts`, B38) | - |
| the request path is decoded exactly once | E2 | `context.path`: raw, query cut | `decodeURIComponent(context.path)` once; a malformed escape throws `BadRequestException` (400) | Elysia hands the path over undecoded, `%00` and malformed escapes included (`test/unit/elysia/file.test.ts`, B38a) | - |
| a path outside the root answers 403 | E2 | - | the rewritten path joined to the root must stay inside it, and a found file's `realpath` must stay inside the root's `realpath` (symlinks); otherwise `ForbiddenException` | no Elysia mechanism exists (`@elysiajs/static` is a dependency, a non-goal) | - |
| a NUL byte is a miss | E2 | - | a decoded path containing `\0` is never handed to the file system | - | - |
| `rewriteRequestPath`, `onFound`, `onNotFound` | E2 | - | called from the route glue; a plain hook gets the Asena wrapper, an `@Override` hook the raw Elysia context; an `@Override` `onNotFound` hands the miss to the route's own handler glue | - | - |
| a miss never runs the global middlewares twice and never falls through to a wildcard route | E1 | the request already matched the static route; the error hook sees the entered frames and does not drive the globals again | none beyond the stage 2 error glue | - | - |

### First-failure log

No scenario failed after the first honest implementation: all 16 static-file ids passed on the first run of the
area. Ladder note: the fixture code in `dist/areas/static/fixtures/components.js` and `scenarios.js` was read before
writing the glue (L3), because the contract does not say what the hooks receive or what `override` means on a static
hook; the `override` semantics were then taken from the hono reference adapter (L5, `prepareStaticEndpoint`).

### Mutation probes (stage 4, local)

| Mutation | Static area | `test/unit/static` |
| --- | --- | --- |
| realpath containment removed (symlink leaving the root) | not caught, 19 pass | caught: "refuses a symlink that leaves the root" |
| lexical containment removed, realpath check kept | not caught (the realpath check still answers 403 for existing files) | not caught; only a missing file outside the root changes from 403 to 404 |
| M18: path decoded twice | caught by `P1.static.010` | caught: "decodes the path exactly once" |

### Findings

#### SE-static-03 (GAP)

- Observation: no scenario serves a symlink. An adapter that checks containment only on the joined path serves a file
  outside the root through a symlink inside it, and the whole static area stays green.
- Evidence: mutation probe above (realpath check removed: static area 19 pass / 2 red, unchanged);
  `test/unit/static/static.test.ts` "refuses a symlink that leaves the root with 403 and serves one that stays inside".
- Why it matters: symlinks into shared directories are common in deployments; a third-party author has no signal.
- Proposed change: `P1.static.018` - a fixture root with one symlink pointing outside it and one pointing inside;
  assert the outside one never returns the secret and the inside one is served. The fixture would have to create the
  links at run time, since `files` in a packed tarball may not keep them.
- Status: confirmed.

#### SE-static-04 (DOC)

- Observation: `BaseStaticServeParams` declares `root`, `rewriteRequestPath`, `onFound` and `onNotFound` as required,
  but core's `PrepareStaticServeConfigService.prepare` sets each to `undefined` when the service does not define it.
  `AsenaStaticServeHandler.override` has no doc comment, and `@Override`'s doc says it is "only used in middleware".
  The static rules the suite enforces - decode once, 400 for a malformed escape, 403 outside the root, a NUL byte is
  a miss, an `@Override` `onNotFound` falls through to the route handler - are stated only in scenario titles.
- Evidence: `node_modules/@asenajs/asena/dist/lib/server/src/services/PrepareStaticServeConfigService.js`;
  `dist/lib/adapter/types/BaseStaticServeParams.d.ts`; `dist/lib/server/decorators/Override.d.ts`.
- Why it matters: an author implementing from the types reaches `undefined()` at run time, and has to read a
  first-party adapter (L5) to learn what `override` means on a static hook.
- Proposed change: make the four members optional in the type, and document the static rules and `override` on
  `BaseStaticServeParams` / `AsenaStaticServeHandler`, or list them in the README's area section.
- Status: confirmed.

#### SE-static-05 (DOC)

- Observation: the contract does not say which path `onFound` / `onNotFound` receive. The suite checks only
  `endsWith('/hello.txt')`, which the rewritten request path and the file path under the root both satisfy. This
  adapter passes the file path under the root (`join(root, rewritten)`).
- Evidence: `dist/areas/static/scenarios.js` (`P1.static.004`, `.005`, `.012`, `.016`).
- Why it matters to a third-party author: an application hook that logs, counts or re-reads the file gets a URL path
  on one adapter and a file-system path on another, and the suite accepts both.
- Proposed change: document the argument, then assert it exactly.
- Status: confirmed.

#### SE-static-06 (GAP)

- Observation: no scenario serves a file the process cannot read. `file()` of an unreadable path ends in Bun's 500
  HTML page (B38, as for a missing file); this adapter checks `access(R_OK)` first and answers 403 through the error
  path. Under the conformance run that branch never executes (`lib/static/index.ts` line 92 uncovered).
- Evidence: coverage table in `docs/suite-evaluation.md` section 7; `test/unit/static/static.test.ts` ("answers a file
  it cannot read with 403 through the error chain", skipped under uid 0).
- Why it matters to a third-party author: a file with the wrong owner after a deploy is a routine accident; on a
  framework like Elysia it answers Bun's development error page (with a stack) instead of the application's error
  chain, and the suite would not show it.
- Proposed change: a fixture file made mode 000 at run time; expect 403 (or the contract's answer) and no HTML error
  page. It cannot run as root.
- Status: confirmed.

Stage 8 mutation probes (full table in `docs/suite-evaluation.md` section 7): M17 (no containment check at all) is
caught by `P1.static.010` and `.011`; M18 (path decoded twice) by `.010`.

### Shared-file edits

| File | Edit | Why | Test |
| --- | --- | --- | --- |
| `lib/ElysiaAdapter.ts` | `mountRoute` builds the route's handler glue once and passes it to `createStaticHandler` as a third argument | an `@Override` `onNotFound` hands the miss to the route handler (`P1.static.006`); the stage 2 seam gave the static glue no way to reach it | `test/unit/static/static.test.ts` "an @Override onNotFound hands the miss to the route handler" |
| `test/unit/lifecycle/seams.test.ts` | the two `(WP-09)` cases removed | the seam is filled | - |
