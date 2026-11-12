# Setup: obtaining and wiring the conformance package

## Steps taken

1. In the suite worktree (`5b8f2a1`): `bun install --frozen-lockfile`, `bun run build`.
2. In `packages/conformance`: `bun pm pack --destination <adapter>/vendor`. The package's `prepack` script runs the
   build a second time. The tarball holds 129 files, 101.33 KB packed.
3. `git status --porcelain` in the suite worktree was empty and `HEAD` was `5b8f2a1` afterwards.
4. In the adapter: `bun add -d ./vendor/asenajs-adapter-conformance-0.12.0-dev.0.tgz`. Bun wrote the specifier
   `./vendor/asenajs-adapter-conformance-0.12.0-dev.0.tgz` (no `file:` prefix) and the tarball's integrity into
   `bun.lock`.
5. `test/conformance.adapter.ts` and `test/conformance.test.ts` as in the README's "Two files" section.

## zod check

`node_modules` contains no `zod` (`bun pm ls --all` lists none). With `optional.zodValidator: false` the entry loads,
registers all 256 scenarios and reports the 15 flag-gated ones as skipped with `[cap:optional.zodValidator]`. The
README's statement that zod is needed only with the flag `true` holds; no finding.

## What a third party could not have done from the README

| Id | Type | Observation | Evidence | Proposed change | Status |
| --- | --- | --- | --- | --- | --- |
| SE-setup-01 | DOC | The README's install line `bun add -d @asenajs/adapter-conformance` fails: the package is not on npm (`npm view @asenajs/adapter-conformance` answers 404). The only way in was to build it from the suite repository and pack it, which needs the suite's own toolchain and lockfile | `npm view` 404, 2026-11-12 | publish the package, or document the build-and-pack route until it is published | confirmed |
| SE-setup-02 | DOC | The flags table header says "Why it is optional (core 0.12)" while the package's peer range and the install section say `^0.13.0`; the package version itself is `0.12.0-dev.0` | `packages/conformance/README.md`, `package.json` | align the table header with the peer range | confirmed |
| SE-setup-03 | MESSAGE (seed C16) | The package ships compiled JavaScript without source maps (`find node_modules/@asenajs/adapter-conformance -name '*.map'` finds 0), so a failure's stack and the line numbers this report cites point into `dist/`, not the scenario source | `dist/areas/*/scenarios.js` | ship source maps, or the `src/` tree next to `dist/` | confirmed |
| SE-setup-04 | DOC (seed C17) | `defineContext(schemas: object)` forces `schemas as never` in every descriptor (the README's own sample does it); `cliTemplate` is documented as unread, which is accurate but leaves a member with no use | README lines 34, 102-121 | type `defineContext` with core's `RequestSchemas` | confirmed |

## Not needed

- No `link:` or `file:` directory dependency; exactly one `@asenajs/asena` in `node_modules`
  (`P1.resolution.001` passes).
- The descriptor typechecks under this repo's `tsconfig.typecheck.json` without casts beyond the README's
  `schemas as never`.
