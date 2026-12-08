import { CliError } from './errors.js';

export type OutputFormat = 'text' | 'json' | 'compact-json';

export interface OutputOptions {
  format: OutputFormat;
  quiet?: boolean;
}

export interface SuccessEnvelope<T = unknown> {
  ok: true;
  command: string;
  data: T;
  warnings?: string[];
  meta?: Record<string, unknown>;
}

export interface ErrorEnvelope {
  ok: false;
  command?: string;
  error: {
    code: string;
    message: string;
    details?: unknown;
    candidates?: string[];
    hint?: string;
  };
}

export function resolveOutputFormat(opts: {
  json?: boolean;
  format?: string;
}): OutputFormat {
  if (opts.json) return 'json';
  const raw = (opts.format || process.env.UISTUDIO_OUTPUT || 'text').toLowerCase();
  if (raw === 'json') return 'json';
  if (raw === 'compact-json' || raw === 'compact') return 'compact-json';
  return 'text';
}

export function emitSuccess<T>(
  command: string,
  data: T,
  opts: OutputOptions,
  formatText?: (data: T) => string,
  extra?: { warnings?: string[]; meta?: Record<string, unknown> }
): void {
  if (opts.format === 'json' || opts.format === 'compact-json') {
    const envelope: SuccessEnvelope<T> = {
      ok: true,
      command,
      data,
      ...(extra?.warnings && extra.warnings.length > 0
        ? { warnings: extra.warnings }
        : {}),
      ...(extra?.meta ? { meta: extra.meta } : {}),
    };
    const json =
      opts.format === 'compact-json'
        ? JSON.stringify(envelope)
        : JSON.stringify(envelope, null, 2);
    process.stdout.write(json + '\n');
    return;
  }

  if (opts.quiet) return;

  if (formatText) {
    const text = formatText(data);
    if (text) process.stdout.write(text.endsWith('\n') ? text : text + '\n');
  } else {
    process.stdout.write(JSON.stringify(data, null, 2) + '\n');
  }

  if (extra?.warnings && extra.warnings.length > 0) {
    for (const w of extra.warnings) {
      process.stderr.write(`[warn] ${w}\n`);
    }
  }
}

export function emitError(
  err: unknown,
  opts: OutputOptions,
  command?: string
): number {
  const cliErr =
    err instanceof CliError
      ? err
      : new CliError(err instanceof Error ? err.message : String(err));

  if (opts.format === 'json' || opts.format === 'compact-json') {
    const envelope: ErrorEnvelope = {
      ok: false,
      ...(command ? { command } : {}),
      error: {
        code: cliErr.code,
        message: cliErr.message,
        ...(cliErr.details !== undefined ? { details: cliErr.details } : {}),
        ...(cliErr.candidates && cliErr.candidates.length > 0
          ? { candidates: cliErr.candidates }
          : {}),
        ...(cliErr.hint ? { hint: cliErr.hint } : {}),
      },
    };
    const json =
      opts.format === 'compact-json'
        ? JSON.stringify(envelope)
        : JSON.stringify(envelope, null, 2);
    process.stdout.write(json + '\n');
    return cliErr.exitCode;
  }

  process.stderr.write(`Error [${cliErr.code}]: ${cliErr.message}\n`);
  if (cliErr.candidates && cliErr.candidates.length > 0) {
    process.stderr.write(`Candidates:\n`);
    for (const c of cliErr.candidates) {
      process.stderr.write(`  - ${c}\n`);
    }
  }
  if (cliErr.details !== undefined) {
    process.stderr.write(
      `Details: ${typeof cliErr.details === 'string' ? cliErr.details : JSON.stringify(cliErr.details, null, 2)}\n`
    );
  }
  if (cliErr.hint) {
    process.stderr.write(`Hint: ${cliErr.hint}\n`);
  }
  return cliErr.exitCode;
}

export function formatTable(
  headers: string[],
  rows: string[][]
): string {
  if (rows.length === 0) return '(empty)';
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length))
  );
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  const line = (cols: string[]) =>
    cols.map((c, i) => (c ?? '').padEnd(widths[i])).join('  ').trimEnd();
  return [line(headers), sep, ...rows.map(line)].join('\n');
}
