import type { Command } from 'commander';
import type { UIStudioProject } from '@unity-ui-studio/schema';
import { StudioBackend } from '../core/client.js';
import { emitError, emitSuccess, OutputOptions, resolveOutputFormat } from '../core/output.js';

export interface GlobalCliOptions {
  json?: boolean;
  format?: string;
  project?: string;
  root?: string;
  bridgeUrl?: string;
  offline?: boolean;
  dryRun?: boolean;
  quiet?: boolean;
}

export function getGlobalOptions(cmd: Command): GlobalCliOptions {
  return cmd.optsWithGlobals<GlobalCliOptions>();
}

export function getOutputOptions(globalOpts: GlobalCliOptions): OutputOptions {
  return {
    format: resolveOutputFormat({
      json: globalOpts.json,
      format: globalOpts.format,
    }),
    quiet: Boolean(globalOpts.quiet),
  };
}

export async function connectBackend(
  globalOpts: GlobalCliOptions
): Promise<StudioBackend> {
  return await StudioBackend.connect({
    bridgeUrl: globalOpts.bridgeUrl,
    projectsRoot: globalOpts.root,
    offline: globalOpts.offline,
  });
}

export async function loadActiveProject(
  backend: StudioBackend,
  globalOpts: GlobalCliOptions
): Promise<UIStudioProject> {
  const projectId = await backend.resolveProjectId(globalOpts.project);
  return await backend.loadProject(projectId);
}

export interface CommandResult<T> {
  data: T;
  text?: (data: T) => string;
  warnings?: string[];
  meta?: Record<string, unknown>;
}

export function withCliAction<TArgs extends unknown[]>(
  commandName: string,
  fn: (
    ctx: { globalOpts: GlobalCliOptions; outputOpts: OutputOptions },
    ...args: TArgs
  ) => Promise<CommandResult<unknown>> | CommandResult<unknown>
): (...args: [...TArgs, Command]) => Promise<void> {
  return async (...rawArgs: [...TArgs, Command]) => {
    const cmd = rawArgs[rawArgs.length - 1] as Command;
    const args = rawArgs.slice(0, -1) as unknown as TArgs;
    const globalOpts = getGlobalOptions(cmd);
    const outputOpts = getOutputOptions(globalOpts);
    const startedAt = Date.now();

    try {
      const res = await fn({ globalOpts, outputOpts }, ...args);
      emitSuccess(
        commandName,
        res.data,
        outputOpts,
        res.text,
        {
          warnings: res.warnings,
          meta: {
            elapsedMs: Date.now() - startedAt,
            ...(globalOpts.dryRun ? { dryRun: true } : {}),
            ...(res.meta ?? {}),
          },
        }
      );
    } catch (err) {
      const code = emitError(err, outputOpts, commandName);
      process.exitCode = code;
    }
  };
}
