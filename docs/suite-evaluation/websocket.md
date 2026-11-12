# Area: `websocket`

Owner: stage 6 (WP-11). Also resolves `P1.harness.020` (a WebSocket upgrade over the unix socket of core's harness).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 24 | 23 | 0 | 1 | 0 |

`P1.harness.020` passes (recorded in `harness.json`). Checkpoint after WP-11 (`bun test test/conformance.test.ts`):
256 registered, 186 pass, 55 fail, 15 skip, 3.4 s wall time (WP-07: 162 / 79 / 15). The slowest websocket scenario is
`P1.websocket.031` at about 0.5 s, a fixed wait the scenario itself makes to prove no adapter ping arrives.

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| One route per namespace, upgrade, per-connection handlers | E1 | `.ws(path, { open, message, drain, close, ping, pong })` on a plugin used by the root app; Elysia calls `server.upgrade` and installs the Bun handler object (B39) | none | - | - |
| Unknown namespace, plain GET on a WebSocket path | E1 | Elysia's NOT_FOUND into the error glue, answered 404 (B39) | none | - | - |
| Transport on the server | E1 | `app.server` handed to `transport.init` (default `BunLocalTransport`), one shared `AsenaWebSocketServer` | none | - | - |
| `setWebSocketValue` reaches `ws.data.values` | E1 | Elysia's upgrade spreads the request context into `ws.raw.data` (B39); the stage 2 wrapper puts `values` on the context | none | - | - |
| Upgrade middlewares, `false` refuses with 403 | E2 | plugin `derive` hooks from the stage 2 bridge, `status(403, response)` short-circuit (B22) | `deps.entryHooks(route.middlewares)` | a ws `beforeHandle` runs twice per upgrade (`ws.test.ts`, B39) | - |
| One `AsenaSocket` per connection | E2 | `ws.raw` is the Bun `ServerWebSocket`, `ws.raw.data.id` a stable 16-hex id | core `AsenaSocket(ws.raw, namespace, transport)` kept in a map by id, dropped on close | Elysia hands each event a new `ElysiaWS`, not a socket with Asena's surface | - |
| Handler errors | E2 | Elysia catches a throwing handler and runs the onError hooks of the instance that declared `.ws()`, sending their return to the client; on a plugin that list is empty and the throw vanishes (`ws.test.ts`, B39) | the glue returns nothing, catches and logs through the adapter logger | without the glue a throw is either sent to the client as `{}` (a `Response` from the HTTP error glue serialised by `JSON.stringify`) or lost without a trace | - |
| Text frames reach `onMessage` as strings, not always the bytes sent | E2 | Elysia JSON-parses text frames that start with `"`, `/`, `[` or `{`, and turns any other frame under 16 characters that `Number()` accepts into a number, `true` / `false` / `null` into their values (B39) | `JSON.stringify` of a parsed object or array, `String()` of a number, boolean or `null`; strings and binary pass untouched | `ws.test.ts`: `42` -> number, `{"a": 1}` -> object, `"quoted"` -> `quoted`; the value changes are SE-websocket-02 | replace `ws.raw.data.message` or `listen({ websocket: { message } })` to read the raw frame |
| `onPing` / `onPong` payload | red | Elysia's Bun-level `websocket.ping(ws)` / `pong(ws)` forward only the socket (B39) | an empty `Buffer`, so the contract's `data: Buffer` type holds | `ws.test.ts`: the route's ping handler gets `undefined` | override `ping` / `pong` through `listen({ websocket })` |
| `WSOptions` | E2 | `listen({ websocket })` is spread over Elysia's handlers (B14) | `sendPingStrategy` -> `sendPings`, `maxPayloadLimit` -> `maxPayloadLength`, the rest by name; heartbeat fields dropped | Asena's option names are not Bun's | - |
| Heartbeat, `'adapter'` strategy | E2 | `ws.raw` for core's `startHeartbeat`, `sendPings: false` through `listen({ websocket })` | heartbeat started on open when `heartbeatInterval` is set, stopped on close and at shutdown | Elysia has no heartbeat | - |
| `shutdown()` | E2 | `app.stop(true)` closes sockets with 1001 (B39); the HTTP adapter calls `shutdown()` before it | close every tracked socket with 1001, clear heartbeats, race `transport.destroy()` against the bound (default 5000 ms) | the contract requires `shutdown` itself to close every socket, also under `stop(false)` (unit test "stop() closes open sockets with 1001 ...") | - |

Diagnosis ladder use: the contract (`AsenaWebsocketAdapter.ts`, `WebSocketTransport.ts`, `AsenaSocket.ts`, `types.ts`)
and the README were enough to write the implementation. `<ref-hono>/lib/HonoWebsocketAdapter.ts` was read once
(L5), to see what a first-party adapter does when `heartbeatInterval` is absent and how it bounds `destroy()`; the
answers are recorded under SE-websocket-04 and in the `shutdown()` row.

## First-failure log

| Scenario id | Failure message as printed (trimmed) | Actual cause in the adapter | Ladder level | Note |
| --- | --- | --- | --- | --- |
| `P1.websocket.032` | `expect(ping.payload).toBe('p')` / `Expected: "p"` / `Received: ""` | Elysia drops the ping payload before the route's ping handler (B39); the glue hands `onPing` an empty `Buffer` | L1 | stays red, SE-websocket-01. Predicted by D6 |

Every other websocket scenario and `P1.harness.020` passed on the first full run of the implementation.

## Findings

### SE-websocket-01 (ELYSIA-LIMIT)

- Observation: `onPing` and `onPong` never see the frame's payload. Bun calls `websocket.ping(ws, data)`; Elysia's
  handler object calls `ws.data.ping?.(ws)` without `data`, so the `.ws()` route's `ping(ws, data)` gets `undefined`.
  The adapter passes an empty `Buffer` so a service that reads `data.length` does not crash.
- Evidence: `test/unit/elysia/ws.test.ts` ("ping and pong handlers get the raw socket and no payload");
  `test/unit/websocket/websocket.test.ts` ("onPing receives an empty Buffer"); `P1.websocket.032` red,
  `dist/areas/websocket/scenarios.js:492`.
- Why it matters to a third-party author: a framework that wraps Bun's handlers can lose arguments the contract
  promises; the suite catches it for `onPing` only (`P1.websocket.030` counts pongs and never reads their payload).
- Proposed change: none to the suite for `onPing`. For `onPong`, a scenario that sends a server ping with a payload
  and expects it back in `onPong` would make the pair symmetric.
- Status: confirmed.

### SE-websocket-02 (GAP)

- Observation: `onMessage` receives text frames that went through Elysia's parse and the adapter's re-serialisation
  (`JSON.stringify` for objects and arrays, `String()` for numbers, booleans and `null`). Formatting changes:
  ` 42` arrives as `42`, `"quoted"` as `quoted`, `{"a": 1}` as `{"a":1}`, `1e3` as `1000`. Value changes, for plain
  text that is not JSON: any frame under 16 characters that `Number()` accepts becomes a number first, so
  `05321234567` (a phone number) arrives as `5321234567`, `0x1F` as `31`, `1.50` as `1.5`, `-0` as `0`, `+7` as `7`
  (`elysia/dist/ws/index.mjs` l. 167-177, `parseNumericString` in `elysia/dist/utils.mjs` l. 432-445). The glue cannot
  undo these: the original text is gone before the route's `message` handler runs. `Infinity` survives only because
  the glue uses `String()` (`JSON.stringify(Infinity)` is `null`). The contract
  (`onMessage(ws, message: string | Buffer)`) hands the frame, not a normalised one. No scenario sends a text
  frame whose bytes change under parse-and-stringify: the fixtures send `hello world`, `from-first`, `inherited`,
  `close-me`, `flood` and compact JSON commands built with `JSON.stringify` (`socket.json(...)`), which round-trip.
- Evidence: `test/unit/websocket/websocket.test.ts` ("hands onMessage text frames as strings ..." and "plain text
  that Number() accepts reaches onMessage as Elysia converted it ...") pins the lossy result; the ledger gate is
  green with it. Mutation probe: passing Elysia's parsed value through unrestored fails
  `.003`, `.004`, `.007`, `.011`, `.020`, `.021`, `.023`, `.025`, `.030`, `.031`, `.033`, `.042`, `.050`, so the suite
  catches a non-string message but not a changed string. Those 13 scenarios pass partly because the glue
  re-serialises: they depend on the fixture's `parseCommand`, which `JSON.parse`s the text again (`fixtures/sockets.js`
  l. 88-98).
- Why it matters to a third-party author: an adapter on any framework that pre-parses frames passes the area while
  corrupting user payloads (signed messages, hashes over the raw text, protocols with significant whitespace) and
  changing plain-text values (phone numbers with a leading zero, hex strings, decimal strings with trailing zeros).
- Proposed change: `P1.websocket.008` "a text frame reaches onMessage byte for byte": send ` 42`, `"quoted"`,
  `{"a": 1}`, `true`, a string with a trailing space, `05321234567`, `0x1F`, `1.50` and `Infinity`; the fixture
  records `message` and the scenario expects each unchanged.
- Status: confirmed.

### SE-websocket-03 (GAP)

- Observation: no scenario sets `WSOptions.maxPayloadLimit`, `idleTimeout`, `publishToSelf`, `perMessageDeflate` or
  `closeOnBackpressureLimit`. `maxPayloadLimit` is not a Bun option name (Bun's is `maxPayloadLength`); an adapter that
  spreads `WSOptions` into Bun's options unchanged loses the limit silently, and the suite cannot tell. The first-party
  Hono adapter spreads the remaining options unchanged (`<ref-hono>/lib/HonoWebsocketAdapter.ts` l. 209-295).
- Evidence: `test/unit/websocket/websocket.test.ts` ("maps WSOptions onto the Bun options ...", the client is closed
  with 1009 above eight bytes). Mutation probe: dropping the `maxPayloadLimit` mapping leaves the ledger gate green.
  `grep maxPayload dist/areas/websocket` finds nothing.
- Why it matters to a third-party author: a configured payload limit is a defence against oversized frames; losing it
  is invisible until an attack.
- Proposed change: `P1.websocket.034` "maxPayloadLimit closes a client that sends a larger frame with 1009", with
  `wsOptions: { maxPayloadLimit: 64 }`.
- Status: confirmed.

### SE-websocket-04 (DOC)

- Observation: with `sendPingStrategy: 'adapter'` (the default) and no `heartbeatInterval`, neither the adapter
  nor Bun sends pings. `WSOptions` says `'adapter'` "uses the adapter's heartbeat mechanism" and that
  `heartbeatInterval` is "only used when sendPingStrategy is 'adapter'", while core's `startHeartbeat` has a 30000 ms
  default; whether the default strategy without an interval means "no keepalive" or "every 30 s" is not stated. This
  adapter follows the first-party adapters (no heartbeat without an interval, L5).
- Evidence: `@asenajs/asena` `lib/server/web/websocket/types.ts` (the `WSOptions` doc comments);
  `lib/adapter/AsenaWebsocketAdapter.ts` (`startHeartbeat(ws, intervalMs = 30000)`); both scenarios that test the
  strategy pass `heartbeatInterval: 50`.
- Why it matters to a third-party author: the default configuration decides whether idle connections are kept alive;
  an author reading the contract alone can pick either.
- Proposed change: state the default in `WSOptions.heartbeatInterval`'s doc comment, and pin it with a scenario that
  boots without `heartbeatInterval`.
- Status: confirmed.

### SE-websocket-05 (GAP)

- Observation: no scenario makes a WebSocket service handler throw. What happens then is adapter-defined: this
  adapter logs and keeps the socket open; the first-party Hono adapter also sends a JSON error frame and closes with
  1011 for `onOpen` / `onMessage`; plain Elysia would send the HTTP error glue's `Response` as `{}`, or, with `.ws()` on
  a plugin, drop the error without a log line (pinned in `test/unit/elysia/ws.test.ts`).
- Evidence: `test/unit/websocket/websocket.test.ts` ("a throwing onMessage reaches neither the HTTP error handler nor
  the client, and is logged"); the only `throw` in `dist/areas/websocket/fixtures/sockets.js` is the transport init
  failure of `.041`.
- Why it matters to a third-party author: an error that vanishes without a log, or a framework's HTTP error page
  serialised into a text frame, are both reachable on the first try and both pass the suite.
- Proposed change: `P1.websocket.012` "a throwing onMessage is logged through the server logger, does not reach the
  HTTP onError and does not crash the run"; whether the socket must stay open is a contract decision to make first.
- Status: confirmed.

### SE-websocket-06 (positive note)

- Observation: the one red fails on the assertion that names the divergence (`ping.payload`), at L1, fast (16.0 ms in run 1),
  without disturbing later scenarios.
- Evidence: the red-scenario table in `docs/suite-evaluation.md` section 3 (`P1.websocket.032`, `Expected: "p"` /
  `Received: ""`); the scenarios after it pass in every final run.
- Why it matters to a third-party author: a framework-imposed limit is diagnosed from the printed diff alone, without
  reading the scenario source.
- Proposed change: none; kept as a model for other areas' failure output.
- Status: confirmed.

### SE-websocket-07 (GAP)

- Observation: the transport edges of `shutdown()` and `startWebsocket()` are never reached by the conformance run:
  `transport.destroy()` that does not settle (this adapter bounds it, 5000 ms by default), a socket whose `close()`
  throws during shutdown, and a transport without `publishRemote()` (one warning, since `socket.publish()` then reaches
  the publisher too) (`lib/ElysiaWebsocketAdapter.ts` lines 95-98, 110-111, 132-138 uncovered). A `stop()` that hangs
  on a stuck transport would hang the application's shutdown.
- Evidence: coverage table in `docs/suite-evaluation.md` section 7; `test/unit/websocket/websocket.test.ts` covers the
  bounded destroy, the warning and the throwing `close()` ("a socket whose close() throws during stop(true) is
  logged, and the other sockets and the transport still close").
- Why it matters to a third-party author: shutdown runs on every deploy; a transport that hangs or a socket that
  throws on close stops the process from exiting, and the orchestrator kills it without the remaining sockets or the
  transport having been closed.
- Proposed change: a fixture transport whose `destroy()` never resolves; expect `stop()` to resolve. Whether the bound
  is part of the contract needs a line in `AsenaWebsocketAdapter.shutdown`'s doc comment first.
- Status: confirmed (the scenario's value depends on that contract decision).

Stage 8 mutation probes (full table in `docs/suite-evaluation.md` section 7): M21 (`publishToSelf: true`) is caught
by `P1.websocket.025`, M22 (adapter pings under `'native'`) by `.031`, M32 (upgrade middlewares in a single-function
ws `beforeHandle`, so they run twice) by `.011`, M16 (`stop()` without `shutdown()`) by `.043`; M33 (a `42` frame
handed to `onMessage` as a number) is not caught (SE-websocket-02). A first M32 variant that passed the hooks as an
array ran them once and changed nothing: Elysia runs an array `beforeHandle` once per upgrade, a single function twice
(`test/unit/elysia/ws.test.ts`).

## Shared-file edits

- `test/unit/lifecycle/seams.test.ts` (stage 2): the WP-11 "not implemented" assertions and the WP-11 half of
  "refuses to start a route whose feature is not in yet" are removed, because the seams are now implemented. The WP-09
  and WP-10 assertions are untouched.
- `docs/suite-evaluation/harness.md` (stage 2) reported `P1.harness.020` as pending until WP-13 updated its
  scoreboard; `harness.json` records it as `pass`.
