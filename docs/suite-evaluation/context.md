# Area: `context`

Owner: stage 2 (WP-03; `.007`, `.040`, `.041`, `.045` need the bridge of WP-04, `.006` the error glue of WP-05).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 31 | 28 | 0 | 3 | 0 |

Red: `P1.context.008` (OVERSPEC), `P1.context.011` and `.012` (ELYSIA-LIMIT, one cause). Final review round 3 made
`.011` / `.012` green by re-parsing the query per request; round 4 reverted that as E3 (SE-context-02).

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| one wrapper per request, shared by every hook | E2 | the Elysia context object, the same from `onRequest` to `afterResponse` (B21) | per-request state under a registered symbol on the context; the wrapper class is the route's `contextClass`, found from `context.route` and the method | Elysia has no per-request store the hooks share besides the context itself | - |
| static analysis gives the glue every property | E1 | sucrose: a function that passes the whole context on is given everything (B21) | none: every glue passes the context on | a hook that reads the context dynamically gets nothing (`test/unit/elysia/input.test.ts`) | - |
| `headers` | E1 / E2 | `context.headers` (lower-cased, repeated values joined, B32) | snapshot taken before validation replaces it; on an unmatched request (no `context.headers`, B23) the same map from `context.request.headers` | the not-found context has no `headers` (`input.test.ts`) | - |
| `getBody` / `getParseBody` | E1 | `context.body` from Elysia's parser (B34) | `{}` when Elysia left it undefined | - | - |
| `getArrayBuffer` / `getBlob` / `getFormData` | E2 | Elysia's parser consumes the request | a `parse`-stage hook keeps `request.clone()`; each read clones it again; `getBlob` builds the `Blob` with the request's content type | a served Bun `Request`'s `blob()` has an empty `type`, also on a clone (`test/unit/context/context.test.ts`) | - |
| `getParam` | E1 | `context.params` (B27) | none | - | - |
| `getQuery` / `getQueryAll` / `getAllQueries` | E1 / red | `context.query` | shape only | a repeated key keeps the last value (B31, `input.test.ts`); on a route with a query contract Elysia's Standard Schema parser splits commas and JSON-parses values instead (SE-validation-05) | parse the query string again outside Elysia's query stage (section 3.3 lists it as E3, with `URLSearchParams` or with Elysia's exported `parseQueryFromURL` alike) |
| `getCookie` / `setCookie` / `deleteCookie` | E2 / red | the cookie jar `context.cookie[name]` (B33), `signCookie` / `unsignCookie` from `elysia/utils` | a value the jar JSON-parsed is re-serialised with `JSON.stringify`, so non-canonical JSON text is not returned as sent (SE-context-03); `deleteCookie` sets `value ''`, `maxAge 0`, `expires` epoch through the jar (`remove()` of a cookie the request did not carry writes nothing); on an unmatched request the jar is built with Elysia's own `parseCookie(set, cookieHeader)` from `elysia/cookies`, and Elysia serialises it into the 404; a `BufferSource` secret is decoded as strict UTF-8 and refused otherwise, because Elysia signs with the secret's text and a lossy decode would make distinct binary secrets collide | `input.test.ts` (B33); the not-found context has no jar (B23, `input.test.ts`) | - |
| `res` before `next()` | E2 | - | an empty placeholder `Response`; its headers are moved to `set.headers` when the onion unwinds, so they reach every answer (handler, error, short-circuit, 404) and the answer's own headers win | the value only exists once the handler answered | - |
| `getValue` / `setValue` | E2 | the Elysia context | a `Map` in the per-request state | Elysia's `store` is app-wide | - |
| `setWebSocketValue` / `getWebSocketValue` | E1 | `context.values`, copied into `ws.data` by Elysia's upgrade (B39) | none | - | - |
| `send` / `html` | E2 | the handler's `Response` is merged with `set` (B25) | a web `Response` with an explicit content type, because a rebuilt `Response` loses the type Bun would infer | `context.test.ts`, B25 | - |
| `redirect` | E1 | `context.redirect(url)` | the glue answers with it when the handler, or a middleware that does not call `next()`, returns nothing (the contract types `redirect` as `void`) | - | - |
| `routePattern` | E1 | `context.route` | none | - | - |
| `getRequestIp` | E1 | `context.server.requestIP(context.request)` (B43) | cached | - | - |
| `setResponseHeader` / `appendResponseHeader` | E1 | `context.set.headers` | append joins with `, `, except `Set-Cookie`, which is staged as an array (Elysia sends one header per entry); the `Response`'s own value wins (B25) | - | - |

## First-failure log

| Scenario id | Failure message as printed (trimmed) | Actual cause in the adapter | Ladder level | Note |
| --- | --- | --- | --- | --- |
| `P1.context.003` | `- "type": "text/plain;charset=utf-8"` / `+ "type": ""` | `getBlob` returned the clone's own `blob()`, whose type Bun leaves empty on a served request | L1 | fixed in WP-03 |
| `P1.context.008` | `"json, whitespace only"`, `- 200 {first: {}, second: {}}` / `+ 500` | Elysia's parser rejects the body before the handler runs | L1 (plus B34) | red |
| `P1.context.011` | `color: [` `- "red",` `"blue" ]` | `context.query` keeps the last value | L1 | red |
| `P1.context.012` | `- color: ["red", "blue"]` / `+ color: "blue"` | same | L1 | red, same cause |

The fixtures and scenario sources were read up front (`src/areas/context/*`, L4) to plan the work order; every
failure above was identified from the printed diff alone.

## Findings

### SE-context-01 (OVERSPEC)

- Observation: `P1.context.008` requires `getBody()` to resolve `{}` for an `application/json` body that is only
  whitespace. Elysia's default JSON parser answers such a body with `ParseError`. The adapter's global `parse` hook
  (`retainBody`) runs before that parser and could read the body from a clone, so the ordering is not the obstacle.
  The rejected E2 design: in that hook, read the clone's text and return `{}` for a whitespace-only
  `application/json` body, so Elysia skips its own parser. Rejected because section 3.3 allows a parse-hook parser
  only for a content type Elysia does not parse; answering for `application/json` takes Elysia's JSON parse step over
  for those requests, which the request-input line lists as E3, and it reads every JSON body a second time.
- Evidence: `test/unit/elysia/input.test.ts` ("[B34] a whitespace-only JSON body ..." and "[B34] a parse hook that
  returns nothing keeps the default parser", which pins that a parse hook runs first); the assertion is
  `dist/areas/context/scenarios.js:248`. `AsenaContext.getBody` documents no empty-body rule.
- Why it matters to a third-party author: an adapter on a framework with its own body parser cannot meet it without
  replacing that parser for JSON.
- Proposed change: drop the whitespace-only case from `.008`, or state the empty-body rule in the `getBody` doc
  comment so the requirement is part of the contract.
- Status: confirmed.

### SE-context-02 (ELYSIA-LIMIT)

- Observation: `getQueryAll` / `getAllQueries` cannot report repeated keys: `context.query` keeps the last value only.
- Evidence: `test/unit/elysia/input.test.ts` ("[B31] ..."), `test/unit/context/context.test.ts` ("reads Elysia's
  context.query, so a repeated query key keeps only its last value").
- Why it matters: the contract documents `["red", "blue"]` explicitly; an Elysia adapter is red here by design.
- Scope: routes without a `query` contract. On a route with one, Elysia's Standard Schema query parser collects
  repeated keys but also splits commas and JSON-parses values (SE-validation-05).
- History: final review round 3 withdrew this finding and made the getters re-parse the URL with Elysia's exported
  `parseQueryFromURL`, every key as an array hint. Round 4 reverted that: section 3.3 lists re-parsing the query to
  recover what `context.query` dropped as E3, whichever parser does it, and the array hint made the parser split or
  truncate any value starting with `[` (`?q=[abc` read as `'ab'`); `context.test.ts` ("returns a query value that
  starts with [ as its raw string ...") pins the raw values. Making `.011` / `.012` green that way is the user's call.
- Proposed change: none for the suite; the two scenarios name the behaviour precisely.
- Status: confirmed.

### SE-context-03 (ELYSIA-LIMIT)

- Observation: Elysia's cookie jar JSON-parses a value that looks like JSON (B33) and keeps no original text, so
  `getCookie` can only re-serialise it: `{"x": 1}` reads as `{"x":1}`, `{"x":1.50}` as `{"x":1.5}`, `[1, 2]` as
  `[1,2]`, and `{"n":12345678901234567890}` loses digits. `getCookie` is typed to return the cookie's string; the
  original text is only reachable by parsing the `Cookie` header outside the jar (E3). Compact JSON round-trips, which
  is the only JSON-looking cookie the suite sends.
- Evidence: `test/unit/elysia/input.test.ts` ("[B33] the cookie jar JSON-parses ..."),
  `test/unit/context/context.test.ts` ("reads a JSON-looking cookie as the re-serialised value ...").
- Why it matters to a third-party author: an adapter on a framework that parses cookies for it (Elysia, and any jar
  with a JSON convenience) changes the value an application signed or stored, and every scenario still passes because
  the only JSON cookie sent is already in canonical form.
- Proposed change: a context scenario with a non-canonical JSON cookie (`{"x": 1}`) expecting the text as sent.
- Status: confirmed.

### SE-context-04 (GAP, DOC, seed C15)

- Observation: no answer is pinned for a handler that returns nothing. This adapter answers an empty 200 (Elysia's
  own rule, B12); mutation probe M30 (the glue throws instead, a logged 500) changed no conformance outcome. The
  contract types the handler as returning a `Response` and does not say what an absent one means.
- Evidence: M30 in `docs/suite-evaluation.md` section 7; `test/unit/context/context.test.ts` ("answers an empty 200
  for a handler that returns nothing").
- Why it matters to a third-party author: frameworks disagree here (an empty 200, a 204, a hang or a 500), so a
  forgotten `return` in an application answers differently per adapter and the suite accepts all of them.
- Proposed change: decide the rule (empty 200, 204 or 500) in the handler type's doc comment, then pin it.
- Status: confirmed.

### SE-context-05 (GAP, seed D13)

- Observation: no scenario reads or writes a cookie in a global middleware on an unmatched path. Elysia's not-found
  context has no cookie jar (B23); this adapter builds one with Elysia's `parseCookie`, and that code never runs under
  the conformance run (`lib/ElysiaContextWrapper.ts`, the `jar()` fallback, uncovered).
- Evidence: coverage table in section 7; `test/unit/errors/errors.test.ts` ("gives a global middleware on an unmatched
  path a cookie jar built by Elysia's parseCookie").
- Why it matters to a third-party author: frameworks often build their per-request extras (cookie jar, parsed query)
  only for matched routes, so an authentication or session middleware that reads a cookie can crash or read nothing
  on a 404 path, and no scenario would show it.
- Proposed change: a global middleware that reads cookie `a` and sets cookie `b` on every request; a request to an
  unmatched path with `Cookie: a=1` expects the 404 to carry `Set-Cookie: b=...` and the middleware to have seen `1`.
- Status: confirmed.

### SE-context-06 (GAP)

- Observation: two context members are never used by any scenario: `getWebSocketValue()` and assigning `ctx.res`
  (`grep -rn getWebSocketValue dist` finds nothing). Both are unreached under the conformance run.
- Evidence: coverage table in section 7; this repo pins both: `test/unit/websocket/websocket.test.ts`
  ("getWebSocketValue in a later upgrade middleware reads what an earlier one set") and
  `test/unit/pipeline/bridge.test.ts` ("answers with the Response a middleware assigns to ctx.res after next() ...").
- Why it matters to a third-party author: an adapter can ship a `getWebSocketValue()` that returns nothing, or a `res`
  setter the framework ignores, and pass the whole suite; an upgrade middleware chain that hands a user from one
  middleware to the next, or a middleware that replaces the answer by assignment, then breaks only in production.
- Proposed change: an upgrade middleware that calls `setWebSocketValue(x)` and then `getWebSocketValue()`, expecting
  `x`; a middleware that assigns `ctx.res` after `next()`, expecting the assigned answer.
- Status: confirmed.

### SE-context-07 (OVERSPEC, seed C14)

- Observation: fixtures read `req.url` (absolute), `req.method`, `res.status` and call `res.headers.set` after
  `next()` (`dist/areas/context/fixtures/surface.js:183`, `dist/areas/middleware/fixtures/neutral.js:30`, `:310`,
  `dist/areas/routing/fixtures/controllers.js:320`), although `AsenaContext<R, S>` leaves `R` to the adapter. No
  effect on this adapter (`R` is the web `Request`), but an adapter whose `R` is its framework's request fails these
  scenarios on a property the contract does not promise.
- Evidence: the fixture lines above; `AsenaContext<R, S>` in `@asenajs/asena/adapter` types `req` as `R` with no
  bound; this adapter's `req` getter returns `context.request` (`lib/ElysiaContextWrapper.ts`).
- Why it matters to a third-party author: an author who exposes the framework's native request as `req`, which the
  generic allows, gets reds in context, middleware and routing that look like adapter bugs but are fixture
  assumptions.
- Proposed change: fix `R` to `Request` in the contract, or read only through `AsenaContext` members in the fixtures.
- Status: confirmed (from the sources; not encountered here).
