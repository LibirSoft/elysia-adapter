# Tasks

Open work for `@asenajs/elysia-adapter`, as of commit `d96f14a`. `KI-nn` refers to
[`docs/known-issues.md`](docs/known-issues.md). Groups are in priority order.

## 1. Verification debt

- [ ] Review the last fix commits independently: `54fac4e` (start / stop ordering), `be004cf` (`NOT_FOUND` code,
      `ctx.res` before `next()`, cookies on unmatched paths, binary cookie secrets), `8a52fe0` (query getters back on
      `context.query`), and the document-only commits `252b7f7` and `d96f14a`.
- [ ] For each row of "Fixed but not independently verified" in `docs/known-issues.md`, confirm that the test added
      with the fix fails without it.
- [ ] Add tests for the behaviour nothing pins today (KI-24).

## 2. Bugs

- [ ] KI-01: keep headers a handler sets on `ctx.res` on routes without a middleware; add the missing test.
- [ ] KI-02: give the adapter's own 403 and the rate limiter's 429 an explicit content type, and decide what a
      hand-built application `Response` without one should be served as.
- [ ] KI-03: remove the stream headers on an early stream failure when `set.headers` is a `Headers` instance; test
      it with two cookies.
- [ ] KI-04: report a stream callback error that arrives after `close()` or during an abort.
- [ ] KI-05: refresh `readyState` and `subscriptions` on the per-connection socket before each WebSocket event.
- [ ] KI-06: wait for asynchronous `onClose` handlers, within the shutdown timeout, before destroying the transport.
- [ ] KI-07: resolve the static root's real path per request, or again when the containment check fails.
- [ ] KI-08: make the legacy validator's two cache modes answer the same requests the same way (after the decision
      in group 4), with a parity test over both.
- [ ] KI-09, KI-10, KI-11: cookie and redirect edge cases - non-UTF-8 `BufferSource` secrets, an unreturned redirect
      in the error and not-found handlers, the missing default `Path` on unmatched paths.
- [ ] KI-12, KI-13: static files - check the real parent directory before answering a miss, and treat a file that
      disappears between the checks as a miss.
- [ ] KI-14, KI-15: streams - release queued writes and fire `onAbort` on an abort after `close()`; cancel a piped
      source when the client disconnects.
- [ ] KI-16, KI-17: built-ins - guard `getRequestIp` like the other optional members; send `Vary: Origin` for
      requests without `Origin` when an allow-list is set, or correct the document.
- [ ] KI-18, KI-19, KI-20, KI-21: export the legacy `ValidationError` or record it as private; decide when the
      `serveOptions` provider runs; log the error glue's last-resort answers; decide the issue path of a nested
      query value.

## 3. Performance

- [ ] Retain the request body on demand instead of cloning every request in the global parse hook
      (`lib/pipeline/request.ts`); the raw-body getters and the contract's media-type check are the only readers.
- [ ] Static files: fewer awaited file-system calls per request (`lib/static/index.ts`), keeping the symlink-escape
      check and the readability check.
- [ ] Profile the GET path; its cause has not been investigated.
- [ ] KI-22: one translator lookup per error instead of one per legacy route, constant-time eviction in the rate
      limiter, one serialisation per SSE frame.
- [ ] Add a repeatable benchmark to the repository (the scenarios and setup of the "Performance" section in
      `docs/known-issues.md`).

## 4. Decisions to make

- [ ] Repeated query keys (`P1.context.011` / `.012`): keep them red, or parse the query string in the adapter.
      Whatever is decided should also cover the legacy validator, which already parses the query itself when
      `validatorCache` is `false` (KI-08).
- [ ] Add the zod validator dialect, or stay TypeBox-only (15 conformance scenarios are skipped today).
- [ ] Keep the adapter an experiment, or bring it to release quality. Groups 2, 3 and 6 are only worth finishing in
      the second case.

## 5. Cleanup

- [ ] Delete `lib/utils/notImplemented.ts` and the unused `WebsocketRoute` / `WebsocketDeps` types in
      `lib/websocket/index.ts`; nothing imports them.
- [ ] Fold the two remaining tests of `test/unit/lifecycle/seams.test.ts` into the stream and lifecycle tests and
      delete the file.
- [ ] One global-middleware type instead of `GlobalMiddlewareEntry` (`lib/ElysiaAdapter.ts`) and `GlobalMiddleware`
      (`lib/pipeline/bridge.ts`); one way of passing an absent config (drop `config ?? {}`).
- [ ] One GET / HEAD body check instead of `assertBodyContractMethod` (`lib/validation/contract.ts`) and
      `assertDeclarable` (`lib/validation/legacy.ts`); the second parses the method back out of a display label.
- [ ] One place for the `route` cast repeated in `lib/ElysiaContextWrapper.ts` and `lib/pipeline/routes.ts`.
- [ ] The start-up error for a non-TypeBox validator names the route and target twice
      (`lib/validation/legacy.ts`).
- [ ] Rename the `/cookie-dropped` route in `test/unit/elysia/lifecycle.test.ts`; the test asserts that the cookie is
      kept.
- [ ] KI-23: start the ledger gate with `process.execPath`, check `tarballSha256` against the vendored tarball, make
      the rate limiter's eviction test independent of timing.
- [ ] Resolve the 18 `no-explicit-any` lint warnings.
- [ ] KI-25: update the coverage figures and the other out-of-date statements in `docs/suite-evaluation.md` and
      `docs/suite-evaluation/`.

## 6. Not yet evaluated

- [ ] Production mode (`NODE_ENV=production`); the conformance suite and the unit tests ran only in Elysia's
      development mode.
- [ ] `attachDevtools`.
- [ ] Elysia 2.x.
- [ ] Part 2 of the suite (its ecosystem packages).
- [ ] A differential run of the same scenarios against `@asenajs/ergenecore` and `@asenajs/hono-adapter`.
- [ ] CI: lint, typecheck, unit tests and the ledger gate on every push.

## 7. Upstream

- [ ] File the 67 findings of `docs/suite-evaluation.md` (section 6) with the conformance suite's repository; they
      are about the suite, not about this adapter.
