# @asenajs/elysia-adapter

An experimental [AsenaJS](https://asena.sh) HTTP and WebSocket adapter built on [Elysia](https://elysiajs.com).

This package is experimental and not published to npm. It exists to measure how far Elysia's own machinery reaches
into the Asena adapter contract, using `@asenajs/adapter-conformance`; the results are in
[docs/suite-evaluation.md](docs/suite-evaluation.md).

## Installation

From a local checkout (`bun run build`, then `bun pm pack`), together with its peers:

```bash
bun add @asenajs/asena @asenajs/asena-logger elysia ./asenajs-elysia-adapter-0.1.0.tgz
```

## Usage

```typescript
import { AsenaServerFactory } from '@asenajs/asena';
import { Controller } from '@asenajs/asena/decorators';
import { Get } from '@asenajs/asena/decorators/http';
import { AsenaLogger } from '@asenajs/asena-logger';
import { createElysiaAdapter, type Context } from '@asenajs/elysia-adapter';

@Controller('/')
class HelloController {
  @Get('/')
  async hello(context: Context) {
    return context.send('Hello World!');
  }
}

const logger = new AsenaLogger();
const adapter = createElysiaAdapter({ logger });

const server = await AsenaServerFactory.create({ adapter, logger, port: 3000, components: [HelloController] });

await server.start();
```

The legacy `validator:` dialect is TypeBox (Elysia's `t`), not zod.

## Tests

- `bun run test` runs the unit tests and the ledger gate: it runs the conformance suite and checks every scenario
  against the expected outcome recorded in `test/ledger/` (pass, skipped by a capability flag, or an explained red).
- A bare `bun test` also runs `test/conformance.test.ts` directly and is red by design: some conformance scenarios
  need behaviour Elysia cannot deliver without bypassing it, and each of them is recorded in the ledger with its
  reason.

Documentation for AsenaJS lives at https://asena.sh.
