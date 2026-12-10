import crypto from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { sha256Buffer } from './chunker.js';
import {
  isSafeManifestRelPath,
  type BundledManifest,
  type SignedUpdateManifest,
  type UpdateChunkEntry,
} from './manifest.js';
import { getReleaseDir, getUpdatesLayoutPaths } from './paths.js';
import type { UpdateProgressInfo } from './types.js';

export interface LocalReuseSource {
  /** Base directory containing the files described by `manifestPath` (or explicit resolver). */
  resolveFilePath: (manifestRelPath: string) => string | null;
  manifestPath: string;
}

interface LocalChunkRef {
  filePath: string;
  rawOffset: number;
  rawSize: number;
}

interface LocalReuseIndex {
  filesBySha256: Map<string, string>;
  chunksBySha256: Map<string, LocalChunkRef>;
}

interface ByteRangeGroup {
  start: number;
  end: number; // inclusive
  chunks: UpdateChunkEntry[];
}

export interface DiffDownloadOptions {
  manifest: SignedUpdateManifest;
  packUrl: string;
  updatesRootDir: string;
  localSources: LocalReuseSource[];
  fetchImpl?: typeof fetch;
  onProgress?: (progress: UpdateProgressInfo) => void;
  /** Maximum byte gap between two needed chunks to coalesce into one HTTP Range request. */
  rangeGapThresholdBytes?: number;
  /** Maximum total span of a single HTTP Range request. */
  maxRangeSpanBytes?: number;
}

export interface DiffDownloadResult {
  releaseDir: string;
  downloadedBytes: number;
  totalDiffBytes: number;
  fullPayloadBytes: number;
  reusedPercent: number;
  filesTotal: number;
  filesUpdated: number;
  httpRangeRequests: number;
}

const DEFAULT_RANGE_GAP_THRESHOLD = 16 * 1024;
const DEFAULT_MAX_RANGE_SPAN = 2 * 1024 * 1024;

function buildLocalReuseIndex(sources: LocalReuseSource[]): LocalReuseIndex {
  const filesBySha256 = new Map<string, string>();
  const chunksBySha256 = new Map<string, LocalChunkRef>();

  for (const source of sources) {
    if (!fs.existsSync(source.manifestPath)) continue;
    let parsed: BundledManifest | SignedUpdateManifest;
    try {
      parsed = JSON.parse(fs.readFileSync(source.manifestPath, 'utf8')) as
        | BundledManifest
        | SignedUpdateManifest;
    } catch {
      continue;
    }
    if (!Array.isArray(parsed.files)) continue;

    for (const f of parsed.files) {
      if (!isSafeManifestRelPath(f.path)) continue;
      const diskPath = source.resolveFilePath(f.path);
      if (!diskPath || !fs.existsSync(diskPath)) continue;

      if (!filesBySha256.has(f.sha256)) {
        filesBySha256.set(f.sha256, diskPath);
      }

      let cursor = 0;
      for (const c of f.chunks) {
        const rawOffset =
          'rawOffset' in c && typeof c.rawOffset === 'number'
            ? c.rawOffset
            : cursor;
        if (!chunksBySha256.has(c.sha256)) {
          chunksBySha256.set(c.sha256, {
            filePath: diskPath,
            rawOffset,
            rawSize: c.rawSize,
          });
        }
        cursor = rawOffset + c.rawSize;
      }
    }
  }

  return { filesBySha256, chunksBySha256 };
}

/**
 * Coalesces sorted missing chunks into efficient HTTP Range groups.
 */
export function coalesceChunkRanges(
  missingChunks: UpdateChunkEntry[],
  gapThresholdBytes: number = DEFAULT_RANGE_GAP_THRESHOLD,
  maxSpanBytes: number = DEFAULT_MAX_RANGE_SPAN
): ByteRangeGroup[] {
  if (missingChunks.length === 0) return [];

  // Deduplicate by offset+compressedSize and sort ascending by offset
  const uniqueByOffset = new Map<string, UpdateChunkEntry>();
  for (const c of missingChunks) {
    const key = `${c.offset}:${c.compressedSize}`;
    if (!uniqueByOffset.has(key)) {
      uniqueByOffset.set(key, c);
    }
  }
  const sorted = Array.from(uniqueByOffset.values()).sort(
    (a, b) => a.offset - b.offset
  );

  const groups: ByteRangeGroup[] = [];
  let current: ByteRangeGroup = {
    start: sorted[0].offset,
    end: sorted[0].offset + sorted[0].compressedSize - 1,
    chunks: [sorted[0]],
  };

  for (let i = 1; i < sorted.length; i++) {
    const chunk = sorted[i];
    const chunkStart = chunk.offset;
    const chunkEnd = chunk.offset + chunk.compressedSize - 1;
    const gap = chunkStart - (current.end + 1);
    const mergedEnd = Math.max(current.end, chunkEnd);
    const mergedSpan = mergedEnd - current.start + 1;

    if (gap <= gapThresholdBytes && mergedSpan <= maxSpanBytes) {
      current.end = mergedEnd;
      current.chunks.push(chunk);
    } else {
      groups.push(current);
      current = {
        start: chunkStart,
        end: chunkEnd,
        chunks: [chunk],
      };
    }
  }
  groups.push(current);
  return groups;
}

async function readLocalChunkBytes(ref: LocalChunkRef): Promise<Buffer | null> {
  if (ref.rawSize === 0) return Buffer.alloc(0);
  let handle: fsPromises.FileHandle | null = null;
  try {
    handle = await fsPromises.open(ref.filePath, 'r');
    const buf = Buffer.allocUnsafe(ref.rawSize);
    const { bytesRead } = await handle.read(buf, 0, ref.rawSize, ref.rawOffset);
    if (bytesRead !== ref.rawSize) return null;
    return buf;
  } catch {
    return null;
  } finally {
    if (handle) {
      await handle.close().catch(() => undefined);
    }
  }
}

/**
 * Downloads only the missing FastCDC chunks via HTTP Range requests, reconstructs all files
 * into an isolated staging folder, verifies every chunk & file SHA-256, and atomically moves
 * the release into `updates/releases/<version>/`.
 */
export async function downloadAndStageIncrementalUpdate(
  options: DiffDownloadOptions
): Promise<DiffDownloadResult> {
  const {
    manifest,
    packUrl,
    updatesRootDir,
    localSources,
    fetchImpl = fetch,
    onProgress,
    rangeGapThresholdBytes = DEFAULT_RANGE_GAP_THRESHOLD,
    maxRangeSpanBytes = DEFAULT_MAX_RANGE_SPAN,
  } = options;

  const { releasesDir, stagingDir } = getUpdatesLayoutPaths(updatesRootDir);
  await fsPromises.mkdir(releasesDir, { recursive: true });
  await fsPromises.mkdir(stagingDir, { recursive: true });

  const finalReleaseDir = getReleaseDir(updatesRootDir, manifest.version);
  const nonce = crypto.randomBytes(6).toString('hex');
  const tempStageDir = path.join(stagingDir, `${manifest.version}-${nonce}`);
  await fsPromises.mkdir(tempStageDir, { recursive: true });

  const localIndex = buildLocalReuseIndex(localSources);

  // Plan which files can be copied whole, which chunks can be reused locally,
  // and which chunks must be fetched over HTTP.
  const fullPayloadBytes = manifest.files.reduce((acc, f) => acc + f.rawSize, 0);
  const filesTotal = manifest.files.length;
  let filesUpdated = 0;

  const wholeFileCopies = new Map<string, string>(); // target relPath -> verified local diskPath
  const missingChunksBySha = new Map<string, UpdateChunkEntry>();

  for (const file of manifest.files) {
    const candidateDisk = localIndex.filesBySha256.get(file.sha256);
    if (candidateDisk) {
      // Double-check actual disk hash before trusting whole-file reuse
      try {
        const buf = await fsPromises.readFile(candidateDisk);
        if (buf.length === file.rawSize && sha256Buffer(buf) === file.sha256) {
          wholeFileCopies.set(file.path, candidateDisk);
          continue;
        }
      } catch {
        // Fall through to chunk-level assembly
      }
    }

    filesUpdated++;
    for (const chunk of file.chunks) {
      if (chunk.rawSize === 0) continue;
      if (localIndex.chunksBySha256.has(chunk.sha256)) continue;
      if (!missingChunksBySha.has(chunk.sha256)) {
        missingChunksBySha.set(chunk.sha256, chunk);
      }
    }
  }

  // Verify local chunks lazily; any local chunk that fails verification gets added to missing list
  const verifiedLocalChunks = new Map<string, Buffer>();
  for (const file of manifest.files) {
    if (wholeFileCopies.has(file.path)) continue;
    for (const chunk of file.chunks) {
      if (chunk.rawSize === 0) continue;
      if (
        missingChunksBySha.has(chunk.sha256) ||
        verifiedLocalChunks.has(chunk.sha256)
      ) {
        continue;
      }
      const ref = localIndex.chunksBySha256.get(chunk.sha256);
      if (!ref) {
        missingChunksBySha.set(chunk.sha256, chunk);
        continue;
      }
      const raw = await readLocalChunkBytes(ref);
      if (raw && sha256Buffer(raw) === chunk.sha256) {
        verifiedLocalChunks.set(chunk.sha256, raw);
      } else {
        missingChunksBySha.set(chunk.sha256, chunk);
      }
    }
  }

  const rangeGroups = coalesceChunkRanges(
    Array.from(missingChunksBySha.values()),
    rangeGapThresholdBytes,
    maxRangeSpanBytes
  );
  const totalDiffBytes = rangeGroups.reduce(
    (acc, g) => acc + (g.end - g.start + 1),
    0
  );
  const reusedPercent =
    fullPayloadBytes > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              ((fullPayloadBytes -
                Array.from(missingChunksBySha.values()).reduce(
                  (acc, c) => acc + c.rawSize,
                  0
                )) /
                fullPayloadBytes) *
                1000
            ) / 10
          )
        )
      : 100;

  let downloadedBytes = 0;
  let httpRangeRequests = 0;
  const downloadedChunks = new Map<string, Buffer>();

  const emitProgress = (percentOverride?: number) => {
    const pct =
      percentOverride ??
      (totalDiffBytes === 0
        ? 95
        : Math.min(95, Math.round((downloadedBytes / totalDiffBytes) * 95)));
    onProgress?.({
      percent: pct,
      downloadedBytes,
      totalDiffBytes,
      fullPayloadBytes,
      reusedPercent,
      filesTotal,
      filesUpdated,
    });
  };

  try {
    emitProgress(0);

    // Fetch missing byte ranges; if server ignores Range and sends 200 OK full pack,
    // extract ALL remaining chunks from that single response without extra requests.
    let fullPackFallbackBuf: Buffer | null = null;

    for (const group of rangeGroups) {
      if (fullPackFallbackBuf) {
        for (const chunk of group.chunks) {
          const compressed = fullPackFallbackBuf.subarray(
            chunk.offset,
            chunk.offset + chunk.compressedSize
          );
          const raw = zlib.gunzipSync(compressed);
          if (raw.length !== chunk.rawSize || sha256Buffer(raw) !== chunk.sha256) {
            throw new Error(
              `Chunk hash mismatch after full-pack fallback for ${chunk.sha256}`
            );
          }
          downloadedChunks.set(chunk.sha256, raw);
        }
        continue;
      }

      httpRangeRequests++;
      const res = await fetchImpl(packUrl, {
        headers: {
          Range: `bytes=${group.start}-${group.end}`,
          'User-Agent': 'Unity-UI-Studio-Updater',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(60_000),
      });

      if (res.status === 206) {
        const rangeBuf = Buffer.from(await res.arrayBuffer());
        const expectedLen = group.end - group.start + 1;
        if (rangeBuf.length < expectedLen) {
          throw new Error(
            `Truncated HTTP 206 response: expected ${expectedLen} bytes, got ${rangeBuf.length}`
          );
        }
        downloadedBytes += rangeBuf.length;
        for (const chunk of group.chunks) {
          const relStart = chunk.offset - group.start;
          const compressed = rangeBuf.subarray(
            relStart,
            relStart + chunk.compressedSize
          );
          const raw = zlib.gunzipSync(compressed);
          if (raw.length !== chunk.rawSize || sha256Buffer(raw) !== chunk.sha256) {
            throw new Error(
              `Chunk SHA-256 verification failed for chunk ${chunk.sha256}`
            );
          }
          downloadedChunks.set(chunk.sha256, raw);
        }
        emitProgress();
      } else if (res.status === 200) {
        // Proxy/server ignored Range header -> gracefully consume complete pack once
        const fullBuf = Buffer.from(await res.arrayBuffer());
        if (sha256Buffer(fullBuf) !== manifest.packSha256) {
          throw new Error('Full pack SHA-256 verification failed.');
        }
        fullPackFallbackBuf = fullBuf;
        downloadedBytes = fullBuf.length;
        for (const chunk of group.chunks) {
          const compressed = fullBuf.subarray(
            chunk.offset,
            chunk.offset + chunk.compressedSize
          );
          const raw = zlib.gunzipSync(compressed);
          if (raw.length !== chunk.rawSize || sha256Buffer(raw) !== chunk.sha256) {
            throw new Error(
              `Chunk SHA-256 verification failed for chunk ${chunk.sha256}`
            );
          }
          downloadedChunks.set(chunk.sha256, raw);
        }
        emitProgress(90);
      } else {
        throw new Error(
          `Failed to download update pack range (${group.start}-${group.end}): HTTP ${res.status}`
        );
      }
    }

    // Reconstruct every file in tempStageDir and verify full-file SHA-256
    for (const file of manifest.files) {
      const targetPath = path.join(tempStageDir, ...file.path.split('/'));
      await fsPromises.mkdir(path.dirname(targetPath), { recursive: true });

      const reusableWholeFile = wholeFileCopies.get(file.path);
      if (reusableWholeFile) {
        await fsPromises.copyFile(reusableWholeFile, targetPath);
        continue;
      }

      const parts: Buffer[] = [];
      for (const chunk of file.chunks) {
        if (chunk.rawSize === 0) {
          parts.push(Buffer.alloc(0));
          continue;
        }
        const buf =
          downloadedChunks.get(chunk.sha256) ??
          verifiedLocalChunks.get(chunk.sha256);
        if (!buf) {
          throw new Error(
            `Missing chunk ${chunk.sha256} while assembling ${file.path}`
          );
        }
        parts.push(buf);
      }

      const assembled = Buffer.concat(parts, file.rawSize);
      if (sha256Buffer(assembled) !== file.sha256) {
        throw new Error(
          `Assembled file SHA-256 mismatch for ${file.path}`
        );
      }
      await fsPromises.writeFile(targetPath, assembled);
    }

    // Persist signed manifest inside the staged release for future incremental diffs
    await fsPromises.writeFile(
      path.join(tempStageDir, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf8'
    );

    // Atomic promotion into releases/<version>/ (with retry for Windows Defender transient locks)
    if (fs.existsSync(finalReleaseDir)) {
      await fsPromises.rm(finalReleaseDir, { recursive: true, force: true });
    }
    const delays = [150, 400, 800];
    let renamed = false;
    let lastRenameErr: unknown = null;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      try {
        await fsPromises.rename(tempStageDir, finalReleaseDir);
        renamed = true;
        break;
      } catch (err) {
        lastRenameErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (
          attempt === delays.length ||
          (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, delays[attempt]));
      }
    }
    if (!renamed) {
      throw lastRenameErr;
    }

    emitProgress(100);

    return {
      releaseDir: finalReleaseDir,
      downloadedBytes,
      totalDiffBytes,
      fullPayloadBytes,
      reusedPercent,
      filesTotal,
      filesUpdated,
      httpRangeRequests,
    };
  } catch (err) {
    await fsPromises
      .rm(tempStageDir, { recursive: true, force: true })
      .catch(() => undefined);
    throw err;
  }
}
