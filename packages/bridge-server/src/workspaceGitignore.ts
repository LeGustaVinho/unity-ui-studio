import fs from 'node:fs/promises';
import path from 'node:path';

export const WORKSPACE_GITIGNORE_BEGIN =
  '# BEGIN Unity UI Studio local caches (auto-managed)';
export const WORKSPACE_GITIGNORE_END =
  '# END Unity UI Studio local caches';

export const WORKSPACE_GITIGNORE_ENTRIES = [
  '_unity-sync/',
  '_unity-raster-cache/',
  '_unity-catalog-cache.json',
  '_editor-state.json',
  '.uistudio-migration-backup-*',
  '*.tmp',
] as const;

export function buildManagedGitignoreBlock(): string {
  return [
    WORKSPACE_GITIGNORE_BEGIN,
    ...WORKSPACE_GITIGNORE_ENTRIES,
    WORKSPACE_GITIGNORE_END,
  ].join('\n');
}

/**
 * Idempotently creates or updates `<rootDir>/.gitignore` to ignore Unity UI Studio's
 * machine-local caches (`_unity-sync/`, `_unity-raster-cache/`, `_unity-catalog-cache.json`,
 * temporary migration backups and atomic write `.tmp` files) without modifying any user rules.
 */
export async function ensureWorkspaceGitignore(
  rootDir: string
): Promise<{ updated: boolean; path: string }> {
  const gitignorePath = path.join(path.resolve(rootDir), '.gitignore');
  const managedBlock = buildManagedGitignoreBlock();

  let existing: string | null = null;
  try {
    existing = await fs.readFile(gitignorePath, 'utf8');
  } catch {
    existing = null;
  }

  if (existing === null) {
    await fs.mkdir(path.dirname(gitignorePath), { recursive: true });
    await fs.writeFile(gitignorePath, `${managedBlock}\n`, 'utf8');
    return { updated: true, path: gitignorePath };
  }

  const normalized = existing.replace(/\r\n/g, '\n');
  const beginIdx = normalized.indexOf(WORKSPACE_GITIGNORE_BEGIN);
  const endIdx = normalized.indexOf(WORKSPACE_GITIGNORE_END);

  let nextContent: string;
  if (beginIdx !== -1 && endIdx !== -1 && endIdx >= beginIdx) {
    const afterEnd = endIdx + WORKSPACE_GITIGNORE_END.length;
    nextContent =
      normalized.slice(0, beginIdx) +
      managedBlock +
      normalized.slice(afterEnd);
  } else {
    const trimmedEnd = normalized.trimEnd();
    nextContent = trimmedEnd
      ? `${trimmedEnd}\n\n${managedBlock}\n`
      : `${managedBlock}\n`;
  }

  if (!nextContent.endsWith('\n')) {
    nextContent += '\n';
  }

  if (nextContent === normalized) {
    return { updated: false, path: gitignorePath };
  }

  const lineEnding = existing.includes('\r\n') ? '\r\n' : '\n';
  const finalContent =
    lineEnding === '\r\n' ? nextContent.replace(/\n/g, '\r\n') : nextContent;
  await fs.writeFile(gitignorePath, finalContent, 'utf8');
  return { updated: true, path: gitignorePath };
}
