# Capabilities turned off

## `optional.zodValidator: false`

Reason: the legacy validator dialect of this adapter is TypeBox (Elysia's `t`), plan Q3.

Skipped ids, measured in the first run (all titles carry `[cap:optional.zodValidator]`):
`P1.validation.001`-`.010`, `P1.smoke.002`, `P1.errors.042`, `P1.exceptions.014`, `P1.middleware.010`,
`P1.harness.011`.

| Skipped id | Contract surface left untested by the suite | Unit test of this repo that covers it |
| --- | --- | --- |
| _open (WP-08)_ | | |

Does the suite's output tell the author the legacy path went untested? _Open (WP-08)._

Proposal: _open (WP-08)._
