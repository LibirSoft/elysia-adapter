# Elysia-first log

One row per contract behaviour: the level it was implemented at (`E1` Elysia as-is, `E2` glue inside something Elysia
calls, `red` when only E3 would reach it), the Elysia mechanism, the glue, why E1 failed (with its
`test/unit/elysia/` test), and for a red what E3 would do. The area files hold the detail; this is the index.

| Area | Behaviour | Level | Elysia mechanism | Glue | Why E1 failed | E3 would do |
| --- | --- | --- | --- | --- | --- | --- |
| lifecycle | serve the app | E1 | `app.listen(options)`, `app.server` returned from `start()` | none | - | - |
| lifecycle | `serveOptions` | E2 | listen options spread after Elysia's defaults (B14) | the provider is awaited in `start()` | - | - |
| lifecycle | listen on a unix socket | E2 | `app.listen({ unix })` | `hostname` and `port` are dropped when `unix` is set | `hostname` with `unix` throws (B18, `listen.test.ts`) | - |
| lifecycle | stop | E2 | `app.stop(closeActiveConnections)` | one shared stop promise; no call when never started; WebSocket `shutdown()` first | a second `stop()` prints through `console.log` (B17, `listen.test.ts`) | - |
| lifecycle | a taken port, `beforeExit` listeners | E1 (pinned) | `reusePort: true` (B19); one listener per `listen()` (B16) | none | `listen.test.ts`, `listen-leak.test.ts` | - |
| routing | register a route | E1 | `app.route(METHOD, path, glue)` on the route's own plugin instance | queued until `start()`; a leading slash for paths without one | - | - |
| routing | path parameters | E1 / red | `context.params` (B27) | none | `%2F` stays encoded (`routing.test.ts`) | decode `%2F` in the adapter |
| context | one wrapper and one value map per request | E2 | the Elysia context, the same object in every hook (B21) | per-request state under a registered symbol | - | - |
| context | the glue sees every property | E1 | static analysis gives everything to a function that passes the context on (B21) | none | a dynamic reader gets nothing (`input.test.ts`) | - |
| context | headers, body, params, query | E1 / E2 | `context.headers` / `body` / `params` / `query` | snapshot before validation; headers from `request.headers` on the not-found context | the not-found context has no `headers` (B23, `input.test.ts`) | - |
| context | repeated query keys | E2 | `parseQueryFromURL` from `elysia/parse-query`, the parser behind `context.query` | the getters parse the URL once per request with every key as an array hint, as the legacy validator does per request | `context.query` keeps the last value (B31, `input.test.ts`) | - |
| context | whitespace-only JSON body | red | `ParseError` (B34) | - | `input.test.ts` | answer `{}` from the adapter's parse hook for `application/json`, taking over a parse step Elysia already owns |
| context | raw body reads | E2 | Elysia's parser consumes the body | a `parse` hook keeps `request.clone()` | - | - |
| context | cookies | E2 | the cookie jar, `signCookie` / `unsignCookie` (B33) | JSON-parsed values back to strings; delete through `set`; a `BufferSource` secret must be valid UTF-8 | `input.test.ts` | - |
| context | cookies on an unmatched request | E2 | `parseCookie(set, cookieHeader)` from `elysia/cookies`, serialised by Elysia into the 404 | the jar is built once per request when the not-found context has none | the not-found context has no jar (B23, `input.test.ts`) | - |
| context | `res` before `next()` | E2 | `set.headers` | a placeholder `Response`, its headers staged when the onion unwinds (`Set-Cookie` as an array, `Vary` merged) | - | - |
| context | a JSON-looking cookie's original text | red (no scenario) | the jar JSON-parses it and keeps no text (B33) | - | `input.test.ts` | parse the `Cookie` header outside the jar |
| context | redirect, staged headers, request IP, route pattern | E1 | `context.redirect`, `set.headers`, `server.requestIP`, `context.route` | none | - | - |
| middleware | the onion | E2 | `derive` per middleware, `onAfterHandle`, `status(code, response)`, `onAfterResponse` (B21, B22, B41) | the bridge of plan Appendix E | Elysia has no `next()` (`lifecycle-bridge.test.ts`) | - |
| middleware | unmatched paths | E2 | `onError` with `NOT_FOUND` (B23) | the error glue drives the global entries | no `derive` runs (B23) | - |
| middleware | `AsyncLocalStorage` around `next()` | E2 | - | `AsyncLocalStorage.snapshot()` (B40) | `lifecycle-bridge.test.ts` | - |
| errors | the application's `onError` and the default | E2 | `app.onError` (B7) | always a `Response`, `set.status` follows it, one log line when the adapter answers | a 200 answer becomes 500 (B24, `lifecycle.test.ts`) | - |
| errors | a thrown `null` / `undefined` | E2 | - | carrier error | Elysia crashes (B7, B42, `errors.test.ts`) | - |
| errors | invalid JSON | E2 | `ParseError` (B34) | `HttpException(400)` | - | - |
| exceptions | `@NotFound` / `onNotFound` | E2 | `NOT_FOUND` in `onError` (B6, B23) | `{ path, method }`, decline and throw -> default 404 | - | - |
| validation | contract schemas | E2 | the route's `{ body, query, params, headers }` take Standard Schema (B35) | a delegating wrapper keeps the issue list; `ValidatedInput` filled from the validated values | `.all` re-validates and lists nothing for async schemas (`validation.test.ts`) | - |
| validation | contract body rules | E2 | Elysia's parser (B34) | `derive` hook for 415; `parse` hook for `+json` | a parse-hook error becomes `ParseError` (`validation.test.ts`) | - |
| validation | raw query strings on a query contract | red (no scenario) | a Standard Schema query uses `parseQueryStandardSchema`: commas split, JSON parsed (B35) | - | `validation.test.ts` | parse the URL and validate outside Elysia |
| validation | body / form contract on GET or HEAD | E2 (refusal) | Elysia never validates a body on GET / HEAD (B35) | `registerRoute` rejects the route at boot | `validation.test.ts` | run the schema outside Elysia |
| validation | validation order | red | headers -> params -> query -> body (B35) | - | `validation.test.ts` | validate the contract outside Elysia |
| static | HTML routes | E1 | `app.get(path, bundle)` registered before any pipeline hook | boot-time collision check | - | - |
| static | the trailing-slash spelling of a page | red | the bundle is native only on its exact path (B30) | - | `html.test.ts` | a handler that reads the bundle |
| validation | legacy TypeBox schemas, `validatorCache` on | E1 | the resolved `t` schemas in the route's `{ body, query, params, headers }` (B35) | factories resolved once at start | - | - |
| validation | legacy: validated body to `getBody` (cached) | E2 | a route-local `beforeHandle` after Elysia validated (B21) | copies `context.body` into `ValidatedInput` | the raw snapshot is taken before validation | - |
| validation | legacy: `validatorCache: false` | E2 | Elysia's exported `getSchemaValidator` and its schema helpers | a route `derive` runs Elysia's steps per request, in Elysia's target order, with the route's coercion options | a route schema is compiled once per route (`legacy.test.ts`) | TypeBox `Value.Check` / `TypeCompiler` directly |
| validation | legacy: a coercing `param` schema | E2 | a route-local `transform` | params copied to a plain object | Bun's params object makes Elysia's default step answer 500 (`typebox.test.ts`, `SE-validation-09`) | - |
| validation | legacy: the adapter's `ValidationError` | E2 | Elysia's `ValidationError` (`.type`, `.all`) | per-route translator to a branded `HttpException(400)` with target, issues, cause | Elysia answers 422 with its own body (`typebox.test.ts`) | - |
| validation | legacy: `json` + `form`, or a body validator on GET / HEAD | E2 (refusal) | one body schema per route; no body validation on GET / HEAD | the start fails, naming the route | - | validate outside Elysia |
| static | serve a found file | E1 | the route handler returns `file(path)` (B38) | - | - | - |
| static | a missing file, a directory | E2 | `throw new NotFoundError()` reaches `onError` with the route kept (B38) | `stat()` before `file()` | `file()` of a missing path ends in Bun's 500 page (`file.test.ts`) | - |
| static | decode once, 400 on a malformed escape | E2 | `context.path` is raw (B38a) | one `decodeURIComponent` | Elysia does not decode the path (`file.test.ts`) | - |
| static | 403 outside the root, symlinks, unreadable files | E2 | - | lexical and `realpath` containment, `access(R_OK)` | no Elysia mechanism (`@elysiajs/static` is a dependency, a non-goal) | - |
| static | `rewriteRequestPath`, `onFound`, `onNotFound`, `@Override` | E2 | - | called from the route glue inside the middleware's `AsyncLocalStorage` snapshot | - | - |
| streaming | streamed body | E2 | a returned async generator (B37) | placeholder `Response` swapped for a queue-fed generator | the writer callback is not a generator; `stream*()` must return a `Response` | a hand-made `ReadableStream` response |
| streaming | SSE frames | E1 | `sse({ id, event, retry, data })` | none | - | - |
| streaming | SSE comments, raw `write` on an SSE writer | E2 | `Uint8Array` chunks pass untouched (B37) | adapter-formatted bytes | `sse()` has no comment field; string chunks are wrapped in `data:` (`stream.test.ts`) | - |
| streaming | backpressure, abort, error callback | E2 | Elysia pulls the generator; `request.signal` | `write()` resolves on take; abort from the signal; error callback in the bridge, a failure before the first chunk answered by the error glue | `return()` queues behind a pending `next()`; a first-`next()` rejection reaches Bun's error page (`stream.test.ts`, B42) | - |
| websocket | one route per namespace, upgrade, handlers, unknown path | E1 | `.ws(path, handlers)` on a plugin; NOT_FOUND for unknown paths (B39) | none | - | - |
| websocket | transport, `setWebSocketValue` | E1 | `app.server` for `transport.init`; the context spread into `ws.raw.data` (B39) | none | - | - |
| websocket | upgrade middlewares | E2 | plugin `derive` hooks, `status(403, response)` (B22) | the stage 2 bridge | a single-function ws `beforeHandle` runs twice per upgrade (`ws.test.ts`, B39) | - |
| websocket | one `AsenaSocket` per connection, handler errors | E2 | `ws.raw`, `ws.raw.data.id` | core `AsenaSocket` kept by id; glue catches and logs | each event gets a new `ElysiaWS`; a plugin `.ws()` throw vanishes (`ws.test.ts`) | - |
| websocket | text frames as strings | E2 (lossy) | Elysia parses text frames (B39) | `JSON.stringify` / `String()` of the parsed value | `ws.test.ts`; value changes are SE-websocket-02 | read the raw frame through `listen({ websocket: { message } })` |
| websocket | `onPing` / `onPong` payload | red | Elysia forwards only the socket (B39) | an empty `Buffer` | `ws.test.ts` | override `ping` / `pong` through `listen({ websocket })` |
| websocket | `WSOptions`, heartbeat, `shutdown()` | E2 | `listen({ websocket })` (B14), `ws.raw` for core's heartbeat, `app.stop(true)` | option names mapped; heartbeat on open; sockets closed with 1001, `destroy()` bounded | Asena's option names are not Bun's; Elysia has no heartbeat | - |
| builtins | CORS and rate limiting | E1 (on the bridge) | none of their own: Asena middlewares on `derive` / `onAfterHandle` / `onError` | none beyond the bridge | - | `@elysiajs/cors` or another plugin dependency |
| builtins | CORS headers on an SSE answer | E1 (on the bridge) | `set.headers` applied by Elysia's stream handler (B37) | none | - | - |

## Elysia configuration deviations

| Setting | Value | Why | Test |
| --- | --- | --- | --- |
| `handler.standardHostname` | `false` | the default answers NOT_FOUND for every fetch-routed request whose `Host` is shorter than four characters | B26, `test/unit/elysia/routing.test.ts` |

No other deviation: `aot`, `precompile`, `systemRouter`, `nativeStaticResponse`, `strictPath`, `normalize` and the
listen defaults are untouched.

## Planner facts corrected by measurement

| Fact | Plan said | Measured on Elysia 1.4.32 / Bun 1.4.4 | Test |
| --- | --- | --- | --- |
| B25 | jar cookies are dropped when the returned `Response` carries its own `Set-Cookie` | they are appended after the `Response`'s own (`own=1`, `jar=jar; Path=/`) | `test/unit/elysia/lifecycle.test.ts` |
| B42 | measurable as an HTTP answer | true in a plain process; under `bun test` the uncaught server error is reported to the runner as a test failure, so the fact is measured through a subprocess fixture | `test/unit/elysia/errors.test.ts` |
| B33 | `.remove()` writes `Max-Age=0; Path=/; Expires=<epoch>` | only for a cookie the request carried; for an absent one it writes nothing, so `deleteCookie` sets the expiry through the jar | `test/unit/elysia/input.test.ts` |
| B35 | `ValidationError.all` lists every issue | it calls `validate` a second time; for an async schema it lists nothing | `test/unit/elysia/validation.test.ts` |
| - | (not in the plan) a served Bun `Request`'s `blob()` keeps the content type | its `type` is empty, also on a clone | `test/unit/context/context.test.ts` |
| B39 | a `beforeHandle` in the `.ws()` options runs twice per upgrade | only when it is a single function; given as an array it runs once (found while building mutation probe M32) | `test/unit/elysia/ws.test.ts` |
| B39 | `ping` / `pong` handlers get the raw socket and no payload | confirmed; and a plugin's `.ws()` never sees the app's `onError` hooks, so a throwing handler there vanishes | `test/unit/elysia/ws.test.ts` |
| - | (not in the plan) a coercing `params` schema works | on Bun 1.4.4 Elysia's default step answers 500 (`unconfigurable property`) | `test/unit/elysia/typebox.test.ts` |
| B37 | a returned generator streams its first chunk at once | the status and headers wait for the first non-empty chunk, as with plain `Bun.serve`; `return()` waits behind a pending `next()` | `test/unit/elysia/stream.test.ts` |

## Grep check (WP-13)

`grep -rnE "Bun\.serve|server\.upgrade|parse: 'none'|CookieMap|new (Readable|Transform)Stream" lib/` is empty at the
end of stage 8: the adapter calls none of the primitives the plan lists as E3.
