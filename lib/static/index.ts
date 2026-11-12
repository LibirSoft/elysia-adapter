import {
  type AsenaStaticServeHandler,
  BadRequestException,
  type BaseStaticServeParams,
  ForbiddenException,
} from '@asenajs/asena/adapter';
import { type Context as ElysiaContext, file, NotFoundError } from 'elysia';
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { Context } from '../defaults/Context';
import { carried } from '../errors';
import type { FeatureDeps } from '../pipeline/deps';
import { stateOf } from '../pipeline/state';
import type { StaticServeExtras } from '../types/StaticServeExtras';

export type StaticHandlerGlue = (context: ElysiaContext) => unknown;

type Params = Partial<BaseStaticServeParams<Context, StaticServeExtras>>;

function decodeOnce(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    throw new BadRequestException();
  }
}

function contains(root: string, path: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

export function createStaticHandler(
  staticServe: BaseStaticServeParams<Context, StaticServeExtras>,
  deps: FeatureDeps,
  fallback: StaticHandlerGlue,
): StaticHandlerGlue {
  const params: Params = staticServe;

  if (!params.root) {
    throw new TypeError("ElysiaAdapter: a static route needs a root - give @StaticServe { root: '...' }");
  }

  const root = resolve(params.root);
  const realRoot = realpath(root).catch(() => root);

  const callHook = async (
    hook: AsenaStaticServeHandler<Context> | undefined,
    path: string,
    context: ElysiaContext,
  ): Promise<void> => {
    if (!hook) return;

    await hook.handler(path, hook.override ? (context as never) : deps.wrapperOf(context));
  };

  return (context) =>
    carried(() => {
      const { run } = stateOf(context);

      return run ? run(() => serve(context)) : serve(context);
    });

  async function serve(context: ElysiaContext): Promise<unknown> {
    const decoded = decodeOnce(context.path);
    const requested = params.rewriteRequestPath ? params.rewriteRequestPath(decoded) : decoded;
    const target = join(root, requested);

    if (!contains(root, target)) throw new ForbiddenException();

    const found = !target.includes('\0') && (await isFile(target));

    if (found && !contains(await realRoot, await realpath(target))) throw new ForbiddenException();

    if (!found) {
      await callHook(params.onNotFound, target, context);

      if (params.onNotFound?.override) return fallback(context);

      throw new NotFoundError();
    }

    await access(target, constants.R_OK).catch(() => {
      throw new ForbiddenException();
    });
    await callHook(params.onFound, target, context);

    return file(target);
  }
}
