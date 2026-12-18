import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  UNITY_SYNC_PROTOCOL_VERSION,
  type UnityIncrementalSyncState,
} from '@unity-ui-studio/schema';
import { parseSimpleMetaGuid } from './metaParser.js';
import { isPathWithinRoot } from './unityPathUtils.js';

const MONITORED_ASSET_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.psd',
  '.psb',
  '.tga',
  '.tif',
  '.tiff',
  '.ttf',
  '.otf',
  '.asset',
  '.spriteatlas',
  '.spriteatlasv2',
  '.prefab',
]);

export interface DiskFileFingerprint {
  guid: string;
  relUnityPath: string;
  fileMtimeMs: number;
  fileSize: number;
  metaMtimeMs: number;
  metaSize: number;
}

export interface IncrementalDiskDiffResult {
  classification: 'noop' | 'removals-only' | 'unity-required';
  reason: string;
  addedGuids: string[];
  modifiedGuids: string[];
  removedGuids: string[];
  dirtyDependentGuids: string[];
  scriptSignature: string;
  currentFilesByGuid: Map<string, DiskFileFingerprint>;
}

export function normalizeScanFolders(scanFolders: string[]): string[] {
  const cleaned = scanFolders
    .map((f) => f.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean);
  return cleaned.length > 0 ? Array.from(new Set(cleaned)).sort() : ['Assets'];
}

async function readMetaGuidFast(metaPath: string): Promise<string | null> {
  try {
    const fh = await fs.open(metaPath, 'r');
    try {
      const buf = Buffer.alloc(512);
      const { bytesRead } = await fh.read(buf, 0, 512, 0);
      return parseSimpleMetaGuid(buf.toString('utf8', 0, bytesRead));
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

async function walkProjectEntries(
  dir: string,
  outFiles: string[],
  outCsFiles: string[],
  visitedRealDirs: Set<string> = new Set()
): Promise<void> {
  try {
    const real = await fs.realpath(dir);
    if (visitedRealDirs.has(real)) return;
    visitedRealDirs.add(real);
  } catch {
    return;
  }

  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (
      entry.name.startsWith('.') ||
      entry.name === 'Library' ||
      entry.name === 'Temp' ||
      entry.name === 'Obj' ||
      entry.name === 'obj' ||
      entry.name === 'Logs' ||
      entry.name === 'node_modules'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkProjectEntries(full, outFiles, outCsFiles, visitedRealDirs);
    } else if (entry.isSymbolicLink()) {
      try {
        const st = await fs.stat(full);
        if (st.isDirectory()) {
          await walkProjectEntries(full, outFiles, outCsFiles, visitedRealDirs);
        } else if (st.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (ext === '.cs') {
            outCsFiles.push(full);
          } else if (MONITORED_ASSET_EXTS.has(ext)) {
            outFiles.push(full);
          }
        }
      } catch {
        // skip broken symlink
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ext === '.cs') {
        outCsFiles.push(full);
      } else if (MONITORED_ASSET_EXTS.has(ext)) {
        outFiles.push(full);
      }
    }
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );
  return results;
}

async function computeScriptSignature(
  projectRoot: string,
  csFiles: string[]
): Promise<string> {
  const sorted = csFiles.slice().sort();
  const entries = await mapWithConcurrency(sorted, 32, async (f) => {
    try {
      const st = await fs.stat(f);
      const rel = path.relative(projectRoot, f).replace(/\\/g, '/');
      return `${rel}:${Math.round(st.mtimeMs)}:${st.size}\n`;
    } catch {
      return null;
    }
  });
  const hash = crypto.createHash('sha1');
  for (const line of entries) {
    if (line !== null) hash.update(line);
  }
  return hash.digest('hex');
}

/**
 * Fast Stage 1 pre-flight disk diff (runs in ~50–300ms BEFORE spawning Unity).
 * Detects whether zero changes occurred ('noop'), only safe deletions occurred ('removals-only'),
 * or Unity must execute an incremental delta export ('unity-required').
 */
export async function computeIncrementalDiskDiff(
  projectPath: string,
  rawScanFolders: string[],
  prevState: UnityIncrementalSyncState | null,
  forceFull = false
): Promise<IncrementalDiskDiffResult> {
  const resolvedRoot = path.resolve(projectPath);
  const scanFolders = normalizeScanFolders(rawScanFolders);

  const monitoredFiles: string[] = [];
  const csFiles: string[] = [];
  for (const folder of scanFolders) {
    const absFolder = path.resolve(resolvedRoot, folder);
    if (!isPathWithinRoot(absFolder, resolvedRoot)) continue;
    await walkProjectEntries(absFolder, monitoredFiles, csFiles);
  }

  // Also hash C# scripts under Assets/ if scanFolders is narrower, to detect custom UI MonoBehaviour edits
  if (!scanFolders.includes('Assets')) {
    const allAssetsCs: string[] = [];
    const ignoredAssets: string[] = [];
    await walkProjectEntries(
      path.join(resolvedRoot, 'Assets'),
      ignoredAssets,
      allAssetsCs
    );
    csFiles.push(...allAssetsCs);
  }
  const scriptSignature = await computeScriptSignature(
    resolvedRoot,
    Array.from(new Set(csFiles))
  );

  // Collect disk fingerprints in parallel with bounded concurrency (32).
  // Always read the 512-byte .meta header so asset swaps/renames with matching mtime+size are never missed,
  // and finish scanning remaining files even when a missing .meta is found so sync-state stays complete.
  const currentFilesByGuid = new Map<string, DiskFileFingerprint>();
  const currentPathsSet = new Set<string>();
  const missingMetaFiles: string[] = [];

  const collectedFingerprints = await mapWithConcurrency(
    monitoredFiles,
    32,
    async (absFile): Promise<DiskFileFingerprint | null> => {
      let fileStat: Awaited<ReturnType<typeof fs.stat>>;
      try {
        fileStat = await fs.stat(absFile);
      } catch {
        // Asset disappeared between walk and stat (deleted) — not a missing .meta
        return null;
      }

      const metaPath = `${absFile}.meta`;
      try {
        const [metaStat, guid] = await Promise.all([
          fs.stat(metaPath),
          readMetaGuidFast(metaPath),
        ]);
        if (!guid) return null;
        const relUnityPath = path
          .relative(resolvedRoot, absFile)
          .replace(/\\/g, '/');
        return {
          guid,
          relUnityPath,
          fileMtimeMs: Math.round(fileStat.mtimeMs),
          fileSize: fileStat.size,
          metaMtimeMs: Math.round(metaStat.mtimeMs),
          metaSize: metaStat.size,
        };
      } catch {
        missingMetaFiles.push(absFile);
        return null;
      }
    }
  );

  for (const fp of collectedFingerprints) {
    if (!fp) continue;
    currentPathsSet.add(fp.relUnityPath);
    currentFilesByGuid.set(fp.guid, fp);
  }

  if (missingMetaFiles.length > 0) {
    missingMetaFiles.sort();
    // File without .meta yet (brand new asset Unity hasn't imported) -> force Unity run!
    return {
      classification: 'unity-required',
      reason: `New asset without .meta detected: ${path.basename(missingMetaFiles[0])}`,
      addedGuids: [],
      modifiedGuids: [],
      removedGuids: [],
      dirtyDependentGuids: [],
      scriptSignature,
      currentFilesByGuid,
    };
  }

  if (forceFull || !prevState) {
    return {
      classification: 'unity-required',
      reason: forceFull ? 'Force full resync requested.' : 'Initial sync for this Unity project.',
      addedGuids: Array.from(currentFilesByGuid.keys()),
      modifiedGuids: [],
      removedGuids: [],
      dirtyDependentGuids: [],
      scriptSignature,
      currentFilesByGuid,
    };
  }

  if (prevState.exporterVersion !== UNITY_SYNC_PROTOCOL_VERSION) {
    return {
      classification: 'unity-required',
      reason: `Exporter protocol upgraded (${prevState.exporterVersion} -> ${UNITY_SYNC_PROTOCOL_VERSION}).`,
      addedGuids: [],
      modifiedGuids: Array.from(currentFilesByGuid.keys()),
      removedGuids: [],
      dirtyDependentGuids: [],
      scriptSignature,
      currentFilesByGuid,
    };
  }

  const prevFolders = normalizeScanFolders(prevState.scanFolders);
  if (
    prevFolders.length !== scanFolders.length ||
    prevFolders.some((f, i) => f !== scanFolders[i])
  ) {
    return {
      classification: 'unity-required',
      reason: 'Scan folders configuration changed.',
      addedGuids: [],
      modifiedGuids: [],
      removedGuids: [],
      dirtyDependentGuids: [],
      scriptSignature,
      currentFilesByGuid,
    };
  }

  const addedGuids: string[] = [];
  const modifiedGuids: string[] = [];
  const removedGuids: string[] = [];

  for (const [guid, fp] of currentFilesByGuid.entries()) {
    const prev = prevState.assetsByGuid[guid];
    if (!prev) {
      // Only treat as added if it's an asset type Unity tracks (ignore random non-TMP .asset files if we want?
      // Better: let Unity classify new .asset/.prefab/.png once and record kind='other' so subsequent runs skip it!)
      addedGuids.push(guid);
      continue;
    }

    const pathChanged = prev.assetPath !== fp.relUnityPath;
    const fileChanged =
      prev.fileMtimeMs === undefined ||
      prev.fileSize === undefined ||
      Math.abs(prev.fileMtimeMs - fp.fileMtimeMs) > 2 ||
      prev.fileSize !== fp.fileSize;
    const metaChanged =
      prev.metaMtimeMs === undefined ||
      prev.metaSize === undefined ||
      Math.abs(prev.metaMtimeMs - fp.metaMtimeMs) > 2 ||
      prev.metaSize !== fp.metaSize;

    if (pathChanged || fileChanged || metaChanged) {
      modifiedGuids.push(guid);
    }
  }

  // Check removed GUIDs (previously inside scanFolders, no longer on disk inside scanFolders)
  for (const [guid, prev] of Object.entries(prevState.assetsByGuid)) {
    const insideScanFolder = scanFolders.some(
      (f) => prev.assetPath === f || prev.assetPath.startsWith(`${f}/`)
    );
    if (!insideScanFolder) continue;
    if (!currentFilesByGuid.has(guid)) {
      removedGuids.push(guid);
    }
  }

  // Build reverse dependency map for transitive invalidation (Nested Prefabs, Variants, SpriteAtlases)
  const reverseDeps = new Map<string, Set<string>>();
  for (const [guid, rec] of Object.entries(prevState.assetsByGuid)) {
    for (const dep of rec.dependencyGuids ?? []) {
      let bucket = reverseDeps.get(dep);
      if (!bucket) {
        bucket = new Set<string>();
        reverseDeps.set(dep, bucket);
      }
      bucket.add(guid);
    }
  }

  const dirtySet = new Set<string>([
    ...addedGuids,
    ...modifiedGuids,
    ...removedGuids,
  ]);
  const dirtyDependentGuids = new Set<string>();
  const queue = Array.from(dirtySet);
  let queueHead = 0;
  while (queueHead < queue.length) {
    const curr = queue[queueHead++];
    const dependents = reverseDeps.get(curr);
    if (!dependents) continue;
    for (const depOwner of dependents) {
      if (!dirtySet.has(depOwner)) {
        dirtySet.add(depOwner);
        dirtyDependentGuids.add(depOwner);
        queue.push(depOwner);
      }
    }
  }

  const scriptsChanged =
    Boolean(prevState.scriptSignature) &&
    prevState.scriptSignature !== scriptSignature;

  if (
    addedGuids.length === 0 &&
    modifiedGuids.length === 0 &&
    removedGuids.length === 0 &&
    !scriptsChanged
  ) {
    return {
      classification: 'noop',
      reason: 'No asset changes detected on disk.',
      addedGuids,
      modifiedGuids,
      removedGuids,
      dirtyDependentGuids: [],
      scriptSignature,
      currentFilesByGuid,
    };
  }

  // Safe removals-only fast path: ONLY assets with no remaining dependents were deleted
  const removedGuidsSet = new Set(removedGuids);
  const remainingDirtyDependents = Array.from(dirtyDependentGuids).filter(
    (g) => !removedGuidsSet.has(g)
  );
  if (
    addedGuids.length === 0 &&
    modifiedGuids.length === 0 &&
    removedGuids.length > 0 &&
    remainingDirtyDependents.length === 0 &&
    !scriptsChanged
  ) {
    return {
      classification: 'removals-only',
      reason: `${removedGuids.length} asset(s) removed with no remaining dependents.`,
      addedGuids,
      modifiedGuids,
      removedGuids,
      dirtyDependentGuids: [],
      scriptSignature,
      currentFilesByGuid,
    };
  }

  const parts: string[] = [];
  if (addedGuids.length > 0) parts.push(`+${addedGuids.length} added`);
  if (modifiedGuids.length > 0) parts.push(`~${modifiedGuids.length} modified`);
  if (removedGuids.length > 0) parts.push(`-${removedGuids.length} removed`);
  if (remainingDirtyDependents.length > 0) {
    parts.push(`${remainingDirtyDependents.length} dependent(s) invalidated`);
  }
  if (scriptsChanged) parts.push('C# scripts modified');

  return {
    classification: 'unity-required',
    reason: parts.join(', '),
    addedGuids,
    modifiedGuids,
    removedGuids,
    dirtyDependentGuids: remainingDirtyDependents,
    scriptSignature,
    currentFilesByGuid,
  };
}
