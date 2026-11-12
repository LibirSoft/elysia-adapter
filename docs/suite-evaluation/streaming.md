# Area: `streaming`

Owner: stage 5 (WP-10).

## Scoreboard

| Registered | Pass | Skip | Red | Pending |
| --- | --- | --- | --- | --- |
| 18 | 18 | 0 | 0 | 0 |

All 18 passed on the first full run after the bridge landed; no scenario needed a second design.

## Elysia-first log

| Behaviour | Level | Elysia mechanism | Glue | Why E1 failed (test) | E3 would do |
| --- | --- | --- | --- | --- | --- |
| streamed body | E2 | a returned async generator is streamed by Elysia (B37) | `createStream` returns a placeholder `Response`; the handler glue swaps it for the generator through `takeStream` | the contract's writer callback is not a generator and `stream*()` must return a `Response` | a hand-made `ReadableStream` / `TransformStream` response |
| stream headers | E2 | `set.headers` staged before the return is applied by Elysia's stream handler (B37) | the placeholder's headers (`text/event-stream` + `no-cache` + `keep-alive`; `text/plain; charset=utf-8` + `nosniff`) are copied to `set` by the handler glue | Elysia's default content type for a string chunk is `text/plain` without `nosniff`, for SSE it needs the header or an `sse()` first chunk | - |
| SSE frames | E1 | `sse({ id, event, retry, data })`, written through `toSSE()` | none for frames without a comment | - | - |
| SSE comment lines | E2 | `Uint8Array` chunks pass untouched under `text/event-stream` (B37) | comment lines formatted by the adapter, the rest of the frame from `sse()` | `sse()` has no comment field (`test/unit/elysia/stream.test.ts`) | - |
| raw `write` on an SSE writer | E2 | as above | strings are encoded to bytes on an SSE writer | Elysia wraps every string chunk of an event stream in `data:` (`test/unit/elysia/stream.test.ts`) | - |
| backpressure | E2 | Elysia pulls the generator from its `ReadableStream.pull` | `write()` resolves when the generator takes the chunk | - | - |
| client abort, `onAbort`, `aborted` | E2 | Elysia's `request.signal` abort listener; the generator's `finally` for a cancel at a `yield` (B37) | the writer listens to `request.signal` too | `return()` queues behind a pending `next()`, so a generator waiting for the next write never reaches `finally` (`test/unit/elysia/stream.test.ts`) | - |
| error callback | E2 | a throw inside the generator: `console.warn`, stream closed, partial body kept (B37) | the bridge runs the callback's `onError`; an unhandled error (no `onError`, or `onError` throws) after the first chunk is rethrown into the generator, so Elysia reports it; one before the first chunk ends the generator with the error glue's answer (Asena `ErrorHandler` or the logged default) | Elysia would print every error and never call `onError`; a rejection of the first `next()` escapes Elysia's handler and reaches Bun's error page (B42) | - |

## First-failure log

No streaming scenario failed after its behaviour was implemented.

## Findings

### SE-streaming-01 (GAP)

- Observation: no scenario calls `write` / `writeln` on an SSE writer. On Elysia, a string chunk of an event stream is
  wrapped in `data:`, so an adapter that forwards `write` strings unchanged turns raw SSE lines into data events.
- Evidence: `test/unit/stream/stream.test.ts` ("write on an SSE writer is sent as is"). Mutation probe: the SSE writer
  built with `super(false)` (strings not encoded) fails that unit test; the full conformance run stays at 180 pass /
  61 fail / 15 skip, all 18 streaming ids still pass.
- Why it matters to a third-party author: on any framework that formats SSE strings itself (Elysia does), the raw path
  is the first thing to break, and the suite never touches it.
- Proposed change: one fixture route that writes `retry: 1\n\n` with `write` and an event with `writeSSE`, asserting the
  parsed events.
- Status: confirmed.

### SE-streaming-02 (GAP)

- Observation: no scenario checks backpressure. An adapter whose `write()` resolves at once buffers the whole stream in
  memory when the client reads slowly.
- Evidence: `test/unit/stream/stream.test.ts` ("a slow reader holds the writer back"). Mutation probe: `push()` resolving
  immediately fails that unit test; the full conformance run stays at 180 pass / 61 fail / 15 skip.
- Why it matters to a third-party author: a large export or a fast producer to a slow client grows memory without
  bound on an adapter that ignores backpressure, and the first sign is the process running out of memory.
- Proposed change: a scenario that writes a large number of chunks while the client does not read, and asserts the
  writer is held back (a bound on resolved writes).
- Status: confirmed.

### SE-streaming-03 (DOC)

- Observation: the contract does not say when the status and headers of a stream reach the client. On Bun they wait for
  the first non-empty body byte - plain `Bun.serve` with a `ReadableStream` behaves the same, so the first-party
  adapters share it. Elysia also awaits the generator's first chunk before it builds the `Response`. An SSE handler that
  waits before its first event leaves an `EventSource` in `CONNECTING` until then.
- Evidence: `test/unit/elysia/stream.test.ts` (an empty first chunk does not send the headers; plain `Bun.serve` holds
  them), `test/unit/stream/stream.test.ts` ("the status and headers wait for the first write").
- Why it matters to a third-party author: an author who sees the client stuck in `CONNECTING` will look for a bug in
  the adapter's header handling, when the runtime defines the behaviour and no adapter can change it.
- Proposed change: one sentence in the `streamSSE` doc comment: the response starts with the first write; write a
  comment frame first to open the connection at once.
- Status: confirmed.

### SE-streaming-04 (DOC)

- Observation: the contract does not state a content type for `stream()`. The adapter stages none, so a content type
  set through `setResponseHeader` wins, and otherwise Elysia infers one from the first chunk: `text/plain` for a string,
  `application/json` for bytes.
- Evidence: `test/unit/stream/stream.test.ts` ("stream() stages no content type", "a content type staged through
  setResponseHeader survives stream()"), `test/unit/elysia/stream.test.ts`.
- Why it matters: a binary download labelled `application/json` is wrong. The stream module cannot see what the handler
  staged, so defaulting to `application/octet-stream` would overwrite a staged content type.
- Proposed change: the contract states the default (none, or `application/octet-stream`) and whether a staged content
  type wins.
- Status: confirmed.

### SE-streaming-05 (DOC)

- Observation: the contract does not say what happens to an error thrown by a stream callback without an error
  callback, or by the error callback itself. After the first chunk this adapter lets Elysia report it as it reports any
  throwing generator (`console.warn`, stream closed, partial body kept). Before the first chunk nothing is sent yet, so
  the error goes through the error path instead: the Asena `ErrorHandler` answers, or the default 500 is answered and
  logged. Ergenecore `console.error`s it (L5, `ErgenecoreContextWrapper.runStreamCallback`).
- Evidence: `test/unit/stream/stream.test.ts` ("a mid-stream error without an error callback is reported the way Elysia
  reports a throwing generator", "a mid-stream error with an error callback prints nothing", "an unhandled error before
  the first write reaches the Asena error handler", "an error callback that throws before the first write answers the
  default 500").
- Why it matters to a third-party author: whether an unhandled stream error must reach the logger, the error handler
  or only the console is undefined, so the same application failure is visible in one deployment's logs and missing
  from another's.
- Proposed change: state in the doc comment that an unhandled stream error ends the stream and is reported by the
  adapter, without fixing the channel.
- Status: confirmed.

### SE-streaming-06 (GAP)

- Observation: the conformance run never reaches several writer and error paths: a callback that fails before its
  first write (the error glue answers instead of a stream; `lib/pipeline/handlerGlue.ts` lines 29-36,
  `lib/stream/index.ts` lines 125-127), an error callback that itself throws (`lib/stream/index.ts` lines 88-89), a
  non-`Error` thrown by the callback (lines 137-139), `writer.closed`, `pipe()` of byte chunks, and `onAbort`
  registered after the abort (`lib/stream/writer.ts`). On Elysia the first of them reached Bun's error page until the
  stage 5 review (B42), and the suite would not have noticed.
- Evidence: coverage table in `docs/suite-evaluation.md` section 7; `test/unit/stream/stream.test.ts` covers the
  error paths and `closed`; a late `onAbort`, `pipe()` of `ArrayBuffer` / `DataView` chunks and a `pipe()` cut short
  by `close()` are covered by no test in this repo either.
- Why it matters to a third-party author: a stream that fails before its first write (a database query that throws)
  is the most common streaming error, and an adapter that sends it to the runtime's error page instead of the
  application's error handler passes the whole streaming area.
- Proposed change: `P1.streaming.019`, an SSE callback that throws before its first write with an `onError` handler
  registered; expect the handler's answer with its own status and content type, not `text/event-stream`.
- Status: confirmed.

Stage 8 mutation probes (full table in `docs/suite-evaluation.md` section 7): M19 (multi-line SSE data not split) is
caught by `P1.streaming.004`, M20 (`onAbort` never fires) by `.008`.

## Decisions

- `write` / `writeln` / `writeSSE` after `close()` or after an abort resolve and write nothing; `close()` is idempotent;
  `closed` stays `false` after an abort.
- `onAbort` registered after the abort runs at once; a listener's own error is dropped.
- A non-`Error` thrown by the callback reaches the error callback as an `Error` whose `cause` is the thrown value.
- An explicit `close()` ends the response at once, also while the callback keeps running.
- A stream is answered only when a route handler returns it. One returned by an Asena `ErrorHandler`, by a middleware
  short-circuit, or by a middleware after `next()` is refused: the callback never runs and the request takes the error
  path with "can be returned only from a route handler" (the default 500, logged, for an `ErrorHandler`). Swapping the
  placeholder in those places too would need the generator handed to Elysia from `derive`, `afterHandle` and `onError`,
  none of which this stage measured; a silent empty 200 was the alternative. A middleware returning the handler's own
  stream (`ctx.res`) after `next()` still streams it.

## Shared-file edits

- `test/unit/lifecycle/seams.test.ts`: the expectation that `createStream` throws `(WP-10)` was removed, since the seam
  is now filled. `takeStream` keeps its "plain value" test there.
- `lib/pipeline/handlerGlue.ts`, `lib/pipeline/errorGlue.ts`, `lib/ElysiaAdapter.ts` (review round 1): the handler glue
  hands `takeStream` the error glue's answer for a failure before the first chunk (`answerStreamFailure`).
- `lib/pipeline/bridge.ts`, `lib/pipeline/errorGlue.ts` (review round 1): a stream placeholder that never reached the
  handler glue (`isPendingStream`) is refused in a middleware short-circuit, in the unwind and from an `ErrorHandler`.
