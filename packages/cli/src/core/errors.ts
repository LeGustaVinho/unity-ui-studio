export type CliExitCode = 0 | 1 | 2 | 3 | 4;

export class CliError extends Error {
  readonly code: string;
  readonly exitCode: CliExitCode;
  readonly details?: unknown;
  readonly candidates?: string[];
  readonly hint?: string;

  constructor(
    message: string,
    opts?: {
      code?: string;
      exitCode?: CliExitCode;
      details?: unknown;
      candidates?: string[];
      hint?: string;
    }
  ) {
    super(message);
    this.name = 'CliError';
    this.code = opts?.code ?? 'CLI_ERROR';
    this.exitCode = opts?.exitCode ?? 1;
    this.details = opts?.details;
    this.candidates = opts?.candidates;
    this.hint = opts?.hint;
  }
}

export function refNotFoundError(
  kind: string,
  ref: string,
  available: string[] = []
): CliError {
  return new CliError(`${kind} not found: "${ref}"`, {
    code: 'REF_NOT_FOUND',
    exitCode: 2,
    candidates: available.slice(0, 20),
    hint:
      available.length > 0
        ? `Available ${kind.toLowerCase()}s: ${available.slice(0, 8).join(', ')}`
        : undefined,
  });
}

export function ambiguousRefError(
  kind: string,
  ref: string,
  candidates: string[]
): CliError {
  return new CliError(
    `Ambiguous ${kind.toLowerCase()} reference "${ref}". Matches multiple items.`,
    {
      code: 'REF_AMBIGUOUS',
      exitCode: 2,
      candidates,
      hint: `Specify an exact ID or full path from: ${candidates.slice(0, 8).join(', ')}`,
    }
  );
}

export function validationError(
  message: string,
  issues?: unknown
): CliError {
  return new CliError(message, {
    code: 'VALIDATION_ERROR',
    exitCode: 3,
    details: issues,
  });
}

export function preconditionError(
  message: string,
  code = 'PRECONDITION_FAILED',
  hint?: string,
  details?: unknown
): CliError {
  return new CliError(message, {
    code,
    exitCode: 4,
    hint,
    details,
  });
}
