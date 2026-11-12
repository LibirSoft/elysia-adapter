# Known issues

`@asenajs/elysia-adapter` is a test-only adapter, written to measure the Asena adapter conformance suite against an
Elysia-first implementation; it is not fit for use in an application. This file lists what is known to be wrong or
missing at commit `d96f14a`. The open work that follows from it is in [`TASKS.md`](../TASKS.md); the experiment's
result is [`suite-evaluation.md`](suite-evaluation.md).

How to read the entries:

- **Severity** is High, Medium or Low. No High-severity bug is open; the two that code review found are in
  [Fixed but not independently verified](#fixed-but-not-independently-verified).
- **Confirmed** says how the entry was checked at `d96f14a`: _reproduced_ means a throwaway script against a started
  adapter showed the behaviour (Bun 1.4.4, Elysia 1.4.32, `@asenajs/asena` 0.13.0); _read_ means it follows from the
  code and was not run.
- Line numbers refer to `d96f14a`.

## Bugs

### Medium

#### KI-01 Headers a handler sets on `ctx.res` are kept only when a middleware called `next()`

- Where: `lib/pipeline/bridge.ts:128`, `lib/ElysiaContextWrapper.ts:74`
- What happens: before a response exists, `ctx.res` is a stand-in `Response`; its headers are copied into the answer
  only while the middleware chain unwinds. A route with no middleware that called `next()` never unwinds. Handler
  `(ctx) => { ctx.res.headers.set('x-early', '1'); return ctx.send('ok'); }` answers 200 without `x-early` on a bare
  route and with `x-early: 1` once any pass-through middleware is on the route, so adding an unrelated global
  middleware (CORS, for example) changes the handler's response.
- Confirmed: reproduced.
- Direction: copy the stand-in's headers in `unwindAfterHandle` also when there are no frames.

#### KI-02 A hand-built `Response` without an explicit content type is served as `application/octet-stream`

- Where: every `Response` an application returns; the adapter's own 403 (`lib/pipeline/bridge.ts:30`) and the rate
  limiter's 429 (`lib/middlewares/RateLimiterMiddleware.ts:58`)
- What happens: `new Response('plain')` from a handler, a middleware or the error handler arrives with
  `content-type: application/octet-stream`; Bun alone, and plain Elysia with a handler that does not take the whole
  context, send `text/plain;charset=utf-8`. Elysia rebuilds the response once any hook or handler receives the whole
  context, which this adapter's glue always does, and Bun's implicit content type is not a header that survives the
  rebuild. Responses with an explicit content type (`ctx.send`, `ctx.html`, `Response.json`) are not affected. Code
  review recorded only the 403 case, as Low; the check showed it applies to every such response, with or without
  staged headers.
- Confirmed: reproduced, on the adapter and on plain Elysia 1.4.32.
- Direction: set `text/plain; charset=utf-8` on the responses the adapter builds; decide what to do for application
  responses (the implicit type is not readable from `response.headers`).

#### KI-03 An early stream failure keeps the stream headers when two or more cookies are staged

- Where: `lib/pipeline/handlerGlue.ts:30`, `lib/pipeline/state.ts:100`
- What happens: a handler sets two cookies and returns `ctx.streamSSE(async () => { throw new Error('early') })`; the
  error handler answers `new Response('handled', { status: 503 })`. The 503 carries `content-type: text/event-stream`,
  `cache-control: no-cache` and `connection: keep-alive`. With zero or one cookie the same route answers without
  them. With several cookies Elysia has already turned `set.headers` into a `Headers` instance, and the removal reads
  it as a plain object.
- Confirmed: reproduced.
- Direction: handle a `Headers`-typed `set.headers` when unstaging. No test pins the removal for `cache-control` and
  `connection` in any case (KI-24).

#### KI-04 A stream callback error after `close()` or after an abort is dropped, depending on timing

- Where: `lib/stream/index.ts:122`
- What happens: `ctx.stream(async (w) => { await w.write('a'); await w.close(); throw new Error('boom') })` answers
  200 `a` and Elysia prints the error with `console.warn`. With an `await` of a few milliseconds between `close()` and
  the `throw`, the same error is not printed, not logged and not passed to the error handler. An error thrown while
  the writer is aborted is dropped the same way. A mid-stream error without an error callback is always reported by
  Elysia's `console.warn`, never by the adapter's logger (recorded as SE-streaming-05).
- Confirmed: reproduced (both timings after `close()`); read (the abort case).
- Direction: report a failure recorded after the generator finished, or while aborted, through the logger.

#### KI-05 The per-connection WebSocket object is a stale snapshot

- Where: `lib/ElysiaWebsocketAdapter.ts:145`
- What happens: one `AsenaSocket` is built when the connection opens and reused for every event; core copies
  `readyState` and `subscriptions` into it once. After `ws.subscribe('room')`, `ws.subscriptions` is `[]` while the
  raw socket lists three topics, and `ws.readyState` is still `1` inside `onClose`. The first-party adapters build a
  new object per event, so a service that leaves its rooms on close or checks `readyState` behaves differently here.
- Confirmed: reproduced.
- Direction: refresh `readyState` and the subscription list from the raw socket before each dispatch.

#### KI-06 `stop()` destroys the WebSocket transport before asynchronous close handlers finish

- Where: `lib/ElysiaWebsocketAdapter.ts:107`
- What happens: with `async onClose() { await Bun.sleep(5); this.in('bye'); }` and one open socket, `stop(false)`
  runs in this order: `onClose` starts, `transport.destroy()`, `stop()` resolves, `onClose` continues,
  `transport.publish()`. A "user left" broadcast from `onClose` therefore lands on a destroyed transport, after
  `stop()` has returned.
- Confirmed: reproduced, with a recording transport.
- Direction: collect the close promises of the sockets being closed and await them, bounded by the shutdown timeout,
  before destroying the transport.

#### KI-07 The static root's real path is resolved once, when the route is registered

- Where: `lib/static/index.ts:53`
- What happens: the root is passed through `realpath` at registration and every file is compared with that value. A
  root that does not exist yet and sits behind a symlinked parent directory falls back to the unresolved path; once
  it is created, every file in it answers 403 (root `<base>/link/public` with `link -> real`, created after start:
  `GET /a.txt` answers 403). From reading the code, a root that is itself a symlink and is repointed while the
  process runs (`current -> releases/N`) answers 403 for every file of the new target.
- Confirmed: reproduced (late-created root); read (repointed symlink).
- Direction: resolve the root per request, or again when the containment check fails.

#### KI-08 The legacy validator's two cache modes disagree on the same request

- Where: `lib/validation/legacy.ts:133` (per-target options), `:151` (own query parse), `:185` (`check`), `:277`
  (per-request validation)
- What happens: with `validatorCache: true` Elysia validates through the route's schemas. With
  `validatorCache: false` the adapter runs Elysia's exported validator steps itself, with coercion lists copied from
  Elysia's unexported route compiler. The two paths differ:

  | Request | `validatorCache: true` | `validatorCache: false` |
  | --- | --- | --- |
  | `GET /p/1/2` on `/p/:id/:other`, param schema `t.Object({ id: t.String() }, { additionalProperties: false })` | 400, `Unexpected property` at `other` | 200 (unknown params are stripped before the check) |
  | missing header under `t.Object({ 'x-a': t.String() })` | one issue (`Expected string`) | two issues (`Expected required property`, `Expected string`) |
  | json validator `t.Number()`, `text/plain` body `5` | `getBody()` is the string `"5"` | `getBody()` is the number `5` |
  | `?q=x&q=y` under `t.Object({ q: t.Array(t.String()) })` | `getQueryAll('q')` is `['x', 'y']` | `['y']` |
  | `?q=[x,y]` under the same schema | `['x', 'y']` | `['[x,y]']` |
  | a factory that returns nothing | one warning, at start | one warning per request |

  In per-request mode the query is validated from the adapter's own call to `parseQueryFromURL` and the result is
  discarded, so the getters still read Elysia's default `context.query`. The same technique was ruled out for the
  query getters themselves (see `P1.context.011` below); whether the two should follow one rule is an open decision.

- Confirmed: reproduced (all six rows).
- Direction: decide the rule first (`TASKS.md`), then either mirror Elysia's route step by step or drop the
  per-request mode; add a parity test over both modes.

### Low

#### KI-09 A `BufferSource` cookie secret that is not valid UTF-8 is refused

- Where: `lib/ElysiaContextWrapper.ts:19`
- What happens: `ctx.setCookie('a', 'v', { secret: new Uint8Array([0x80, 1, 2, 3]) })` throws a `TypeError`; the
  request answers 500 and one error line is logged. A random binary key (`crypto.getRandomValues`) therefore cannot
  be used. A `BufferSource` holding valid UTF-8 signs exactly like the same string. Elysia signs with the secret's
  text, so the bytes cannot be passed through.
- Confirmed: reproduced.

#### KI-10 A redirect made without returning it is ignored in the error and not-found handlers

- Where: `lib/pipeline/errorGlue.ts:52`, `:73`
- What happens: `onError(async (_e, ctx) => { ctx.redirect('/login'); })` answers the default 500, and an
  `onNotFound` that only calls `ctx.redirect('/home')` answers the default 404, both without `Location`. The same
  unreturned call answers 302 in a route handler and in a middleware.
- Confirmed: reproduced.

#### KI-11 A cookie set by a global middleware on an unmatched path has no default `Path`

- Where: `lib/ElysiaContextWrapper.ts:270`
- What happens: a global middleware calls `ctx.setCookie('seen', '1')`. On a matched route the answer carries
  `Set-Cookie: seen=1; Path=/`; on an unmatched path (404) it carries `Set-Cookie: seen=1`, so a browser scopes the
  cookie to the request path.
- Confirmed: reproduced.

#### KI-12 A symlinked directory inside the static root reveals which outside files exist

- Where: `lib/static/index.ts:81`
- What happens: the real-path check runs only for a file that exists. With `public/dir -> ../outside`,
  `GET /dir/exists.txt` answers 403 and `GET /dir/nope.txt` answers 404, and `onNotFound` receives a path that
  resolves outside the root.
- Confirmed: reproduced.

#### KI-13 A file removed between the static handler's checks answers 500

- Where: `lib/static/index.ts:79`, `:81`
- What happens: `realpath(target)` (`:81`) runs after `stat` (`:79`) and its rejection is not caught, so a file
  deleted or replaced in between becomes an internal error instead of a miss.
- Confirmed: read.

#### KI-14 After `close()`, a client abort neither fires `onAbort` nor settles the queued writes

- Where: `lib/stream/writer.ts:83`
- What happens: a callback queues 2000 chunks of 64 KiB without awaiting, calls `close()`, and the client disconnects
  after its first read. 800 ms later `onAbort` has not fired and 52 of the 2000 `write()` promises have settled; the
  rest stay pending with their chunks.
- Confirmed: reproduced.

#### KI-15 `pipe()` keeps waiting on a stalled source after the client disconnects

- Where: `lib/stream/writer.ts:50`
- What happens: `pipe()` checks for the end only between reads. A source that delivers one chunk and then nothing is
  never cancelled when the client aborts; 800 ms later `pipe()` is still pending and the source's `cancel()` has not
  run.
- Confirmed: reproduced.

#### KI-16 `RateLimiterMiddleware` calls the optional `getRequestIp()` without `?.`

- Where: `lib/middlewares/RateLimiterMiddleware.ts:45`
- What happens: `getRequestIp` is an optional member of `AsenaContext`; the same method guards `setResponseHeader`
  with `?.`. On a context without the member the default key throws instead of falling back to `'unknown'`. This
  adapter's own wrapper always has it, so the fault needs a foreign context.
- Confirmed: read.

#### KI-17 `CorsMiddleware` sends no `Vary: Origin` for a request without `Origin`

- Where: `lib/middlewares/CorsMiddleware.ts:44`
- What happens: with `origin: ['https://a.example']`, a request without `Origin` answers with no `Vary` header, so a
  shared cache may serve that answer to a later cross-origin request. `docs/suite-evaluation/builtins.md` says
  `Vary: Origin` is appended "whenever the origin is not the literal `'*'`", which overstates it.
- Confirmed: reproduced.

#### KI-18 The legacy validator's `ValidationError` class is not exported

- Where: `index.ts`, `lib/errors.ts:27`
- What happens: an application cannot `instanceof` the error a TypeBox validation failure raises, or type its
  `target` and `issues`; core's `isValidationError` covers the brand check only.
- Confirmed: read.

#### KI-19 The `serveOptions()` provider runs inside `start()`, on every start

- Where: `lib/ElysiaAdapter.ts:135`, `:208`
- What happens: `serveOptions(provider)` only stores the provider; it is called 0 times at registration and once per
  `start()`. An error in the application's `serveOptions` hook therefore surfaces from `start()`, and a restart calls
  the hook again. The first-party adapters resolve it when `serveOptions()` is called.
- Confirmed: reproduced.

#### KI-20 The error glue's last-resort answers write no log line

- Where: `lib/pipeline/errorGlue.ts:125`, `:132`
- What happens: if the error path itself rejects (a throwing logger, for example), the client gets the fallback 500
  and nothing is logged.
- Confirmed: read.

#### KI-21 The issue path of an invalid nested query value leaves out the property name

- Where: `lib/errors.ts:17`
- What happens: `?f={"a":"x"}` under `t.Object({ f: t.Object({ a: t.Number() }) })` answers
  `issues: [{ path: ['a'], ... }]` in both cache modes, not `['f', 'a']`. `docs/suite-evaluation/validation.md` lists
  the shape under "Decisions pinned by tests", but the only related test asserts the target.
- Confirmed: reproduced.

#### KI-22 Avoidable work on the request path

- Where and what, all read:
  - `lib/ElysiaAdapter.ts:299`: every route with a legacy validator adds an error translator, and every error on any
    route (404s included) runs all of them, one route lookup each.
  - `lib/middlewares/RateLimiterMiddleware.ts:97`: at the 10 000-bucket cap every new key scans and refills every
    bucket.
  - `lib/stream/sse.ts:18`: an SSE frame without a comment is serialised twice, once to validate it and once by
    Elysia.

#### KI-23 Weak spots in the test tooling

- Where and what, all read:
  - `test/conformance.ledger.test.ts:17`: the ledger gate starts whichever `bun` is first on `PATH`, while the
    recorded Bun version is checked against the Bun running the gate.
  - `test/unit/ledger/meta.test.ts`: nothing compares `meta.json`'s `tarballSha256` with the vendored tarball.
  - `test/unit/middlewares/rate-limiter.test.ts:126`: the eviction test fails if two requests are more than 50 ms
    apart.

#### KI-24 Behaviour that no test fails without

- Confirmed by searching the tests, not by mutation:
  - per-request legacy validation of multipart bodies with `t.File` / `t.Files` and of object- or array-valued
    headers and path parameters (`lib/validation/legacy.ts:125`);
  - the static handler's lexical containment check for a missing file outside the root (`lib/static/index.ts:77`;
    `docs/suite-evaluation/static.md` lists the mutation as not caught);
  - the removal of `cache-control` and `connection` on an early stream failure (KI-03);
  - the rate limiter's `'unknown'` key for a request without a client address;
  - a middleware's unreturned redirect on an unmatched path or a malformed body (the matched-route case is tested).

#### KI-25 Statements in the evaluation documents that are out of date

- `docs/suite-evaluation.md` gives coverage as 92.78 % (conformance alone) and 99.14 % (with unit tests); at
  `d96f14a` the figures are 92.07 % and 98.96 %.
- `docs/suite-evaluation.md` section 7 says M31 is the only mutation probe that also passed this repo's unit tests;
  the M35 row of the same table and the summary say M35 did too.
- `docs/suite-evaluation/lifecycle.md` still describes the feature modules as unfilled seams and gives
  `createStaticHandler(staticServe, deps)`; the function takes a third argument, and all the modules exist.
- The two statements named in KI-17 and KI-21.

## Performance

These numbers are measured. Setup: podman container, Bun 1.4.4, 2 CPUs / 1 GiB, server pinned to 2 cores,
`wrk -t4 -c128`, 10 s warm-up and 20 s measured, mean of 2 runs, 0 errors. The runs are short; expect roughly
±5 %. Requests per second:

| Scenario | plain Elysia 1.4.32 | ergenecore 5.1.0 | hono-adapter 5.2.0 | elysia-adapter |
| --- | --- | --- | --- | --- |
| GET + query string | 269k | 246k | 239k | 165k |
| POST JSON + path param + header | 178k | 183k | 177k | 50k |
| POST + body validation | 91k | 179k | 161k | 35k |
| static file | 158k | 196k | 130k | 47k |

Validation uses zod on ergenecore and hono-adapter, and TypeBox on the two Elysia columns. p99 latency is 2.0-5.8 ms
for this adapter against 0.9-2.6 ms for the others; memory is 35-46 MB against 23-34 MB.

- **POST rows, cause confirmed by measurement.** The global parse hook `retainBody` (`lib/pipeline/request.ts:5`,
  registered at `lib/ElysiaAdapter.ts:235`) clones every request whose body Elysia is about to parse, so that
  `getArrayBuffer()`, `getBlob()`, `getFormData()` and the contract's media-type check can read the raw body later.
  With the clone disabled in a scratch copy, a single run gave 126k (POST JSON) and 71k (POST + validation).
- **Static file, cause not measured.** From reading `lib/static/index.ts`, each request awaits three file-system
  calls in sequence before `file()`: `stat` (`:79`), `realpath` (`:81`) and `access` (`:91`).
- **GET, cause not investigated.**

No benchmark is part of this repository.

## Behaviour that differs from the first-party adapters (by design of the experiment)

The experiment's rule is Elysia-first: the adapter uses Elysia's own server, parsers, lifecycle hooks and `.ws()`, and
a conformance scenario that could only pass by going around Elysia stays red. Nine scenarios are red for six causes.
They are recorded in `test/ledger/` and explained in [`suite-evaluation.md`](suite-evaluation.md) (section 3).

| Scenario | What an application observes | Why |
| --- | --- | --- |
| `P1.routing.012` | `%2F` in a path parameter stays encoded: `getParam('id')` is `a%2Fb`, not `a/b` | Elysia limit: it keeps encoded slashes in parameters, and decoding again in the adapter cannot tell `%2F` from `%252F` |
| `P1.context.008` | a whitespace-only `application/json` body answers 400 `Bad Request`; the suite expects `getBody()` to give `{}` | Elysia's JSON parser raises a `ParseError`; the `getBody` contract states no empty-body rule, so the expectation is undocumented |
| `P1.context.011`, `.012` | a repeated query key keeps its last value: `?color=red&color=blue` gives `getQueryAll('color')` `['blue']` and `getAllQueries()` `{ color: 'blue' }` | Elysia limit on routes without a query contract; every value is only reachable by parsing the query string again outside Elysia |
| `P1.validation.025`, `.031` | targets are validated headers, params, query, body; with several invalid targets the 400 names a different `target` than on the first-party adapters (documented order: body/form, query, params, headers) | Elysia limit: its validation order is fixed |
| `P1.static.021`, `.022` | a `@Page` answers only on its exact path; the trailing-slash spelling (`/page/` for `/page`) answers 200 with the JSON body `{}`, neither the page nor a 404 | Elysia serves an HTML bundle only on the registered path; `registerHTMLRoute` documents no trailing-slash rule, so the expectation is undocumented |
| `P1.websocket.032` | `onPing` and `onPong` receive an empty `Buffer`, not the frame's payload | Elysia limit: it does not forward the payload to a `.ws()` route's `ping` / `pong` handler |

The evaluation records further differences that come from Elysia and that no red scenario shows. They are pinned by
this repo's unit tests and were not re-checked for this file:

- a JSON-looking cookie value is re-serialised, not returned as sent (SE-context-03);
- on a route with a `query` contract Elysia switches parsers: a comma splits a value and `[...]` / `{...}` values are
  JSON-parsed (SE-validation-05);
- a `body` or `form` contract, or a `json` / `form` validator, on a GET or HEAD route is refused when the route is
  registered (SE-validation-06);
- WebSocket text frames are parsed by Elysia and re-serialised: `05321234567` reaches `onMessage` as `5321234567`
  (SE-websocket-02);
- each `start()` leaves one `beforeExit` listener on the process (SE-lifecycle-02).

## Not covered / not evaluated

- The zod validator dialect. The legacy validator accepts TypeBox (Elysia's `t`) only; the 15 conformance scenarios
  behind `optional.zodValidator` are skipped.
- Production mode. The conformance suite and the unit tests ran only in Elysia's development mode; the benchmark
  above is the only thing that ran with `NODE_ENV=production`.
- `attachDevtools` is not implemented.
- Elysia 2.x. Every fact holds for Elysia 1.4.32 on Bun 1.4.4 only.
- Part 2 of the suite (its ecosystem packages); only Part 1, `@asenajs/adapter-conformance`, was run.
- A differential run against the published first-party adapters.
- Real TLS, HTTP/2, Node, Deno, Windows.
- There is no CI.
- Lint: `eslint .` reports 0 errors and 18 `no-explicit-any` warnings.
- At `d96f14a` the conformance run gives 232 pass, 15 skip, 9 fail of 256, and `bun run test` (unit tests and the
  ledger gate) passes.

## Fixed but not independently verified

Code review found the following; each was fixed afterwards and the fix was not reviewed again. For the code fixes the
reported input no longer shows the reported behaviour in a scratch run at `d96f14a`, which is a spot check, not a
review.

| Reported | Severity | Fixed in | What remains |
| --- | --- | --- | --- |
| `stop()` could resolve while a `start()` queued behind an earlier `stop()` went on to bind a server | Medium | `54fac4e` | - |
| An application error carrying `code: 'NOT_FOUND'` skipped the error handler and went to the not-found handler | High | `be004cf` | - |
| `ctx.res` was `undefined` until the middleware chain unwound, so a middleware touching it before `next()` answered 500 | Medium | `be004cf` | KI-01 |
| A global middleware using cookies turned every unmatched request into a logged 500 | Medium | `be004cf` | KI-11 |
| `BufferSource` cookie secrets were decoded lossily, so distinct binary secrets signed identically | Medium | `be004cf` | KI-09 (such secrets are now refused) |
| The query getters split or truncated any value starting with `[` (`?q=[abc` read as `ab`) | High | `8a52fe0` | - |
| The query getters parsed the request URL themselves, which the experiment's rule forbids | Medium | `8a52fe0` | `P1.context.011` / `.012` are red again; KI-08 for the legacy validator's own parse |
| The evaluation's list of first-attempt failures left out eight of the nine red scenarios | Low | `252b7f7` | - |

`d96f14a` changes documents only: it brings the evaluation back in line with `8a52fe0` (232 pass, 9 red).
