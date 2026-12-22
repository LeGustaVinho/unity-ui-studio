import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { registerAssetFlowCommentCommands } from './commands/assetFlowCommands.js';
import { registerBackupCommands } from './commands/backupCommands.js';
import { registerIoRenderWebAndAiCommands } from './commands/ioRenderWebCommands.js';
import { registerNodeComponentTemplateCommands } from './commands/nodeCommands.js';
import { registerProjectAndWorkspaceCommands } from './commands/projectCommands.js';
import { registerScreenAndAlternativeCommands } from './commands/screenCommands.js';

declare const __UISTUDIO_CLI_VERSION__: string | undefined;

function resolveCliVersion(): string {
  if (
    typeof __UISTUDIO_CLI_VERSION__ === 'string' &&
    __UISTUDIO_CLI_VERSION__.trim().length > 0
  ) {
    return __UISTUDIO_CLI_VERSION__.trim();
  }
  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(dir, '..', 'package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      version?: string;
    };
    if (typeof parsed.version === 'string' && parsed.version.trim().length > 0) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback below
  }
  return '0.0.0';
}

export function createCliProgram(): Command {
  const program = new Command();

  program
    .name('uistudio')
    .description(
      'AI-first CLI for Unity UI Studio — inspect, edit, build Unity uGUI screens/popups via DSL or HTML/CSS, audit layouts, sync Unity, and render screen images.'
    )
    .version(resolveCliVersion())
    .option('--json', 'Output structured JSON envelope ({ ok, command, data, warnings?, error? })')
    .option('--format <text|json|compact-json>', 'Output format', 'text')
    .option('-p, --project <idOrName>', 'Target project ID or name')
    .option('--root <absPath>', 'Explicit workspace (Features Root) directory (uses direct disk mode)')
    .option('--bridge-url <url>', 'Bridge server URL (default http://127.0.0.1:4173)')
    .option('--offline', 'Force direct disk mode even if Bridge Server is running')
    .option('--dry-run', 'Validate and compute results without writing changes to disk or bridge')
    .option('-q, --quiet', 'Suppress text output on success');

  registerProjectAndWorkspaceCommands(program);
  registerScreenAndAlternativeCommands(program);
  registerNodeComponentTemplateCommands(program);
  registerAssetFlowCommentCommands(program);
  registerBackupCommands(program);
  registerIoRenderWebAndAiCommands(program);

  return program;
}

export * from './core/client.js';
export * from './core/color.js';
export * from './core/errors.js';
export * from './core/output.js';
export * from './core/refs.js';
export * from './ops/assetOps.js';
export * from './ops/auditOps.js';
export * from './ops/batchExecutor.js';
export * from './ops/commentOps.js';
export * from './ops/componentOps.js';
export * from './ops/dslBuilder.js';
export * from './ops/flowOps.js';
export * from './ops/nodeOps.js';
export * from './ops/projectOps.js';
export * from './ops/schemaIntrospect.js';
export * from './ops/templateOps.js';
export * from './ops/unityOps.js';
export * from './render/browserDiscovery.js';
export * from './render/cdpClient.js';
export * from './render/screenRenderer.js';
export * from './web/cssRasterizer.js';
export * from './web/domExtractorScript.js';
export * from './web/webExporter.js';
export * from './web/webImporter.js';
