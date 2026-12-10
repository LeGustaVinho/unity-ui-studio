import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chunkBufferFastCdc, sha256Buffer } from './chunker.js';
import {
  CURRENT_SHELL_ABI_VERSION,
  signManifestPayload,
  UPDATE_FORMAT_VERSION,
  type BundledManifest,
  type SignedUpdateManifest,
  type UpdateChunkEntry,
  type UpdateFileEntry,
  type UpdateManifestPayload,
} from './manifest.js';

export interface PackSourceFile {
  /** POSIX-relative destination path inside staged release (e.g. "web-editor/index.html"). */
  manifestPath: string;
  /** Absolute source file path on disk. */
  sourcePath: string;
}

export interface BuildUpdatePackOptions {
  version: string;
  minShellVersion?: string;
  shellAbiVersion?: number;
  electronVersion: string;
  releaseNotes?: string;
  files: PackSourceFile[];
  /** Output path for `bundled-manifest.json` (always written when provided). */
  bundledManifestOutPath?: string;
  /** Output directory for `app-update-<version>.pack` and `app-update-manifest.json`. */
  packOutDir?: string;
  /** Ed25519 private key PEM used to sign `app-update-manifest.json`. */
  privateKeyPem?: string;
  /** Only allowed for dry-run / local inspection when privateKeyPem is absent. */
  allowUnsigned?: boolean;
}

export interface BuildUpdatePackResult {
  bundledManifest: BundledManifest;
  manifestPayload: UpdateManifestPayload;
  signedManifest: SignedUpdateManifest | null;
  packPath: string | null;
  manifestPath: string | null;
  totalRawBytes: number;
  packBytes: number;
  uniqueChunkCount: number;
  totalChunkRefs: number;
}

export function collectDirectoryFiles(
  rootDir: string,
  manifestPrefix: string
): PackSourceFile[] {
  const results: PackSourceFile[] = [];
  const walk = (dir: string, relPrefix: string) => {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
      const abs = path.join(dir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(abs, rel);
      } else if (entry.isFile()) {
        results.push({
          manifestPath: `${manifestPrefix}/${rel}`,
          sourcePath: abs,
        });
      }
    }
  };
  if (fs.existsSync(rootDir)) {
    walk(rootDir, '');
  }
  return results;
}

export function collectStandardReleaseFiles(repoRoot: string): PackSourceFile[] {
  const desktopDist = path.join(repoRoot, 'packages', 'desktop', 'dist');
  const files: PackSourceFile[] = [];

  const runtimePath = path.join(desktopDist, 'app-runtime.cjs');
  if (!fs.existsSync(runtimePath)) {
    throw new Error(`Missing built runtime at ${runtimePath}`);
  }
  files.push({ manifestPath: 'runtime/app-runtime.cjs', sourcePath: runtimePath });

  const cliBundledPath = path.join(desktopDist, 'uistudio-bundled.cjs');
  if (!fs.existsSync(cliBundledPath)) {
    throw new Error(`Missing built CLI bundle at ${cliBundledPath}`);
  }
  files.push({ manifestPath: 'cli/uistudio.cjs', sourcePath: cliBundledPath });

  const cliDocPath = path.join(repoRoot, 'CLI.md');
  if (fs.existsSync(cliDocPath)) {
    files.push({ manifestPath: 'CLI.md', sourcePath: cliDocPath });
  }

  const webDist = path.join(repoRoot, 'packages', 'web-editor', 'dist');
  if (!fs.existsSync(path.join(webDist, 'index.html'))) {
    throw new Error(`Missing built web-editor dist at ${webDist}`);
  }
  files.push(...collectDirectoryFiles(webDist, 'web-editor'));

  const unityPkg = path.join(repoRoot, 'packages', 'unity-package');
  if (!fs.existsSync(path.join(unityPkg, 'package.json'))) {
    throw new Error(`Missing unity-package at ${unityPkg}`);
  }
  files.push(...collectDirectoryFiles(unityPkg, 'unity-package'));

  const agentPluginDir = path.join(repoRoot, 'plugins', 'unity-ui-studio');
  if (fs.existsSync(path.join(agentPluginDir, 'plugin.json'))) {
    files.push(...collectDirectoryFiles(agentPluginDir, 'agent-plugin'));
  }

  files.sort((a, b) => a.manifestPath.localeCompare(b.manifestPath));
  return files;
}

export function buildUpdatePack(
  options: BuildUpdatePackOptions
): BuildUpdatePackResult {
  const shellAbiVersion = options.shellAbiVersion ?? CURRENT_SHELL_ABI_VERSION;
  const minShellVersion = options.minShellVersion ?? options.version;
  const sortedFiles = [...options.files].sort((a, b) =>
    a.manifestPath.localeCompare(b.manifestPath)
  );

  // Deduplicate identical chunks within the pack itself
  const packedChunkIndex = new Map<
    string,
    { offset: number; compressedSize: number; rawSize: number }
  >();
  const packParts: Buffer[] = [];
  let packCursor = 0;
  let totalRawBytes = 0;
  let totalChunkRefs = 0;

  const manifestFiles: UpdateFileEntry[] = [];
  const bundledFiles: BundledManifest['files'] = [];

  for (const item of sortedFiles) {
    const rawBuf = fs.readFileSync(item.sourcePath);
    const fileSha = sha256Buffer(rawBuf);
    const cdcChunks = chunkBufferFastCdc(rawBuf);
    totalRawBytes += rawBuf.length;

    const entryChunks: UpdateChunkEntry[] = [];
    const bundledChunks: BundledManifest['files'][number]['chunks'] = [];

    for (const chunk of cdcChunks) {
      totalChunkRefs++;
      bundledChunks.push({
        sha256: chunk.sha256,
        rawOffset: chunk.rawOffset,
        rawSize: chunk.rawSize,
      });

      let existing = packedChunkIndex.get(chunk.sha256);
      if (!existing) {
        const rawSlice = rawBuf.subarray(
          chunk.rawOffset,
          chunk.rawOffset + chunk.rawSize
        );
        const compressed = zlib.gzipSync(rawSlice, { level: 9 });
        existing = {
          offset: packCursor,
          compressedSize: compressed.length,
          rawSize: chunk.rawSize,
        };
        packedChunkIndex.set(chunk.sha256, existing);
        packParts.push(compressed);
        packCursor += compressed.length;
      }

      entryChunks.push({
        sha256: chunk.sha256,
        offset: existing.offset,
        compressedSize: existing.compressedSize,
        rawSize: existing.rawSize,
      });
    }

    manifestFiles.push({
      path: item.manifestPath,
      sha256: fileSha,
      rawSize: rawBuf.length,
      chunks: entryChunks,
    });

    bundledFiles.push({
      path: item.manifestPath,
      sha256: fileSha,
      rawSize: rawBuf.length,
      chunks: bundledChunks,
    });
  }

  const packBuffer = Buffer.concat(packParts, packCursor);
  const packSha256 = sha256Buffer(packBuffer);
  const packFile = `app-update-${options.version}.pack`;

  const bundledManifest: BundledManifest = {
    formatVersion: UPDATE_FORMAT_VERSION,
    version: options.version,
    shellAbiVersion,
    electronVersion: options.electronVersion,
    files: bundledFiles,
  };

  if (options.bundledManifestOutPath) {
    fs.mkdirSync(path.dirname(options.bundledManifestOutPath), {
      recursive: true,
    });
    fs.writeFileSync(
      options.bundledManifestOutPath,
      JSON.stringify(bundledManifest, null, 2),
      'utf8'
    );
  }

  const manifestPayload: UpdateManifestPayload = {
    formatVersion: UPDATE_FORMAT_VERSION,
    version: options.version,
    releasedAt: new Date().toISOString(),
    shellAbiVersion,
    minShellVersion,
    electronVersion: options.electronVersion,
    packFile,
    packSize: packBuffer.length,
    packSha256,
    ...(options.releaseNotes ? { releaseNotes: options.releaseNotes } : {}),
    files: manifestFiles,
  };

  let signedManifest: SignedUpdateManifest | null = null;
  let packPath: string | null = null;
  let manifestPath: string | null = null;

  if (options.packOutDir) {
    fs.mkdirSync(options.packOutDir, { recursive: true });
    packPath = path.join(options.packOutDir, packFile);
    fs.writeFileSync(packPath, packBuffer);

    if (options.privateKeyPem) {
      signedManifest = signManifestPayload(
        manifestPayload,
        options.privateKeyPem
      );
      manifestPath = path.join(options.packOutDir, 'app-update-manifest.json');
      fs.writeFileSync(
        manifestPath,
        JSON.stringify(signedManifest, null, 2),
        'utf8'
      );
    } else if (options.allowUnsigned) {
      manifestPath = path.join(options.packOutDir, 'app-update-manifest.json');
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({ ...manifestPayload, signature: 'UNSIGNED_DRY_RUN' }, null, 2),
        'utf8'
      );
    } else {
      throw new Error(
        'UPDATE_SIGNING_PRIVATE_KEY is required to sign app-update-manifest.json (pass --allow-unsigned only for local dry-runs).'
      );
    }
  }

  return {
    bundledManifest,
    manifestPayload,
    signedManifest,
    packPath,
    manifestPath,
    totalRawBytes,
    packBytes: packBuffer.length,
    uniqueChunkCount: packedChunkIndex.size,
    totalChunkRefs,
  };
}
