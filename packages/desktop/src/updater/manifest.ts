import crypto from 'node:crypto';
import path from 'node:path';

export const UPDATE_FORMAT_VERSION = 1 as const;
export const CURRENT_SHELL_ABI_VERSION = 1 as const;
export const DEFAULT_MIN_SHELL_VERSION = '1.3.1' as const;

export interface UpdateChunkEntry {
  /** SHA-256 of the raw uncompressed chunk bytes. */
  sha256: string;
  /** Byte offset of the gzipped chunk inside `app-update-<version>.pack`. */
  offset: number;
  /** Compressed length in bytes inside `.pack`. */
  compressedSize: number;
  /** Uncompressed length in bytes. */
  rawSize: number;
}

export interface UpdateFileEntry {
  /** POSIX-relative path inside a staged release directory (e.g. "runtime/app-runtime.cjs"). */
  path: string;
  /** SHA-256 of the complete uncompressed file. */
  sha256: string;
  /** Complete uncompressed file size in bytes. */
  rawSize: number;
  /** Ordered FastCDC chunks that reconstruct this file. */
  chunks: UpdateChunkEntry[];
}

export interface UpdateManifestPayload {
  formatVersion: typeof UPDATE_FORMAT_VERSION;
  version: string;
  releasedAt: string;
  shellAbiVersion: number;
  minShellVersion: string;
  electronVersion: string;
  packFile: string;
  packSize: number;
  packSha256: string;
  releaseNotes?: string;
  files: UpdateFileEntry[];
}

export interface SignedUpdateManifest extends UpdateManifestPayload {
  /** Base64-encoded Ed25519 signature over `canonicalizeManifestPayload(payload)`. */
  signature: string;
}

/**
 * Lightweight bundled baseline manifest embedded inside installer `resources/bundled-manifest.json`
 * so even the very first incremental update after a fresh install can reuse local files & chunks.
 */
export interface BundledManifest {
  formatVersion: typeof UPDATE_FORMAT_VERSION;
  version: string;
  shellAbiVersion: number;
  electronVersion: string;
  files: Array<{
    path: string;
    sha256: string;
    rawSize: number;
    chunks: Array<{
      sha256: string;
      rawOffset: number;
      rawSize: number;
    }>;
  }>;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function compareSemver(a: string, b: string): number {
  const [aCore, aPre] = a.trim().replace(/^v/i, '').split('-');
  const [bCore, bPre] = b.trim().replace(/^v/i, '').split('-');
  const pa = aCore.split('.').map((n) => Number(n) || 0);
  const pb = bCore.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (!aPre && bPre) return 1;
  if (aPre && !bPre) return -1;
  if (aPre && bPre) return aPre.localeCompare(bPre);
  return 0;
}

/**
 * Validates that a manifest relative path is strictly POSIX-safe and cannot escape a target root.
 */
export function isSafeManifestRelPath(relPath: string): boolean {
  if (typeof relPath !== 'string' || relPath.length === 0 || relPath.length > 512) {
    return false;
  }
  if (
    relPath.includes('\\') ||
    relPath.includes('\0') ||
    relPath.startsWith('/') ||
    /^[a-zA-Z]:/.test(relPath)
  ) {
    return false;
  }
  const segments = relPath.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      return false;
    }
  }
  const normalized = path.posix.normalize(relPath);
  return normalized === relPath && !normalized.startsWith('..');
}

function stableSortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableSortKeys);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        out[key] = stableSortKeys(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Produces deterministic UTF-8 bytes for Ed25519 signing/verification,
 * excluding the `signature` field.
 */
export function canonicalizeManifestPayload(payload: UpdateManifestPayload): Buffer {
  const { signature: _ignored, ...rest } = payload as SignedUpdateManifest;
  return Buffer.from(JSON.stringify(stableSortKeys(rest)), 'utf8');
}

export function validateManifestStructure(
  raw: unknown
): { ok: true; manifest: SignedUpdateManifest } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Manifest must be a JSON object.' };
  }
  const m = raw as Partial<SignedUpdateManifest>;

  if (m.formatVersion !== UPDATE_FORMAT_VERSION) {
    return {
      ok: false,
      error: `Unsupported update manifest formatVersion: ${String(m.formatVersion)}.`,
    };
  }
  if (typeof m.version !== 'string' || !SEMVER_RE.test(m.version)) {
    return { ok: false, error: `Invalid manifest version: ${String(m.version)}.` };
  }
  if (typeof m.minShellVersion !== 'string' || !SEMVER_RE.test(m.minShellVersion)) {
    return {
      ok: false,
      error: `Invalid manifest minShellVersion: ${String(m.minShellVersion)}.`,
    };
  }
  if (
    typeof m.shellAbiVersion !== 'number' ||
    !Number.isInteger(m.shellAbiVersion) ||
    m.shellAbiVersion < 1
  ) {
    return { ok: false, error: 'Invalid shellAbiVersion.' };
  }
  if (typeof m.electronVersion !== 'string' || m.electronVersion.trim().length === 0) {
    return { ok: false, error: 'Invalid electronVersion.' };
  }
  if (
    typeof m.packFile !== 'string' ||
    !isSafeManifestRelPath(m.packFile) ||
    m.packFile.includes('/')
  ) {
    return { ok: false, error: `Invalid packFile: ${String(m.packFile)}.` };
  }
  if (typeof m.packSize !== 'number' || !Number.isInteger(m.packSize) || m.packSize <= 0) {
    return { ok: false, error: 'Invalid packSize.' };
  }
  if (typeof m.packSha256 !== 'string' || !SHA256_HEX_RE.test(m.packSha256)) {
    return { ok: false, error: 'Invalid packSha256.' };
  }
  if (typeof m.signature !== 'string' || m.signature.trim().length === 0) {
    return { ok: false, error: 'Missing Ed25519 signature.' };
  }
  if (!Array.isArray(m.files) || m.files.length === 0) {
    return { ok: false, error: 'Manifest must include at least one file.' };
  }

  const seenPaths = new Set<string>();
  for (const f of m.files) {
    if (!f || typeof f !== 'object') {
      return { ok: false, error: 'Invalid file entry in manifest.' };
    }
    if (!isSafeManifestRelPath(f.path)) {
      return { ok: false, error: `Unsafe file path in manifest: ${String(f.path)}.` };
    }
    if (seenPaths.has(f.path)) {
      return { ok: false, error: `Duplicate file path in manifest: ${f.path}.` };
    }
    seenPaths.add(f.path);
    if (typeof f.sha256 !== 'string' || !SHA256_HEX_RE.test(f.sha256)) {
      return { ok: false, error: `Invalid sha256 for file ${f.path}.` };
    }
    if (typeof f.rawSize !== 'number' || !Number.isInteger(f.rawSize) || f.rawSize < 0) {
      return { ok: false, error: `Invalid rawSize for file ${f.path}.` };
    }
    if (!Array.isArray(f.chunks) || f.chunks.length === 0) {
      return { ok: false, error: `Missing chunks for file ${f.path}.` };
    }
    let summedRaw = 0;
    for (const c of f.chunks) {
      if (
        !c ||
        typeof c !== 'object' ||
        typeof c.sha256 !== 'string' ||
        !SHA256_HEX_RE.test(c.sha256) ||
        typeof c.offset !== 'number' ||
        !Number.isInteger(c.offset) ||
        c.offset < 0 ||
        typeof c.compressedSize !== 'number' ||
        !Number.isInteger(c.compressedSize) ||
        c.compressedSize <= 0 ||
        typeof c.rawSize !== 'number' ||
        !Number.isInteger(c.rawSize) ||
        c.rawSize < 0 ||
        c.offset + c.compressedSize > m.packSize
      ) {
        return { ok: false, error: `Invalid chunk entry in file ${f.path}.` };
      }
      summedRaw += c.rawSize;
    }
    if (summedRaw !== f.rawSize) {
      return {
        ok: false,
        error: `Chunk rawSize sum (${summedRaw}) does not match rawSize (${f.rawSize}) for ${f.path}.`,
      };
    }
  }

  return { ok: true, manifest: m as SignedUpdateManifest };
}

export function signManifestPayload(
  payload: UpdateManifestPayload,
  privateKeyPem: string
): SignedUpdateManifest {
  const key = crypto.createPrivateKey(privateKeyPem);
  const canonical = canonicalizeManifestPayload(payload);
  const sig = crypto.sign(null, canonical, key).toString('base64');
  return {
    ...payload,
    signature: sig,
  };
}

export function verifySignedManifest(
  raw: unknown,
  publicKeyPem: string
): { ok: true; manifest: SignedUpdateManifest } | { ok: false; error: string } {
  const structured = validateManifestStructure(raw);
  if (!structured.ok) return structured;

  try {
    const publicKey = crypto.createPublicKey(publicKeyPem);
    const canonical = canonicalizeManifestPayload(structured.manifest);
    const sigBuf = Buffer.from(structured.manifest.signature, 'base64');
    const valid = crypto.verify(null, canonical, publicKey, sigBuf);
    if (!valid) {
      return { ok: false, error: 'Ed25519 signature verification failed.' };
    }
    return { ok: true, manifest: structured.manifest };
  } catch (err) {
    return {
      ok: false,
      error: `Ed25519 signature check error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
