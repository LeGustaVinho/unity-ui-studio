import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256Buffer } from '../src/updater/chunker.js';
import {
  compareSemver,
  CURRENT_SHELL_ABI_VERSION,
  isSafeManifestRelPath,
  signManifestPayload,
  UPDATE_FORMAT_VERSION,
  verifySignedManifest,
  type UpdateManifestPayload,
} from '../src/updater/manifest.js';

function makeTestKeyPair() {
  return crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

function makeSamplePayload(): UpdateManifestPayload {
  const fileSha = sha256Buffer(Buffer.from('console.log("ok")'));
  const packSha = sha256Buffer(Buffer.from('pack-bytes'));
  return {
    formatVersion: UPDATE_FORMAT_VERSION,
    version: '1.4.1',
    releasedAt: '2026-12-10T12:00:00.000Z',
    shellAbiVersion: CURRENT_SHELL_ABI_VERSION,
    minShellVersion: '1.4.0',
    electronVersion: '35.7.5',
    packFile: 'app-update-1.4.1.pack',
    packSize: 1024,
    packSha256: packSha,
    releaseNotes: '- Fixed bug',
    files: [
      {
        path: 'runtime/app-runtime.cjs',
        sha256: fileSha,
        rawSize: 17,
        chunks: [
          {
            sha256: fileSha,
            offset: 0,
            compressedSize: 42,
            rawSize: 17,
          },
        ],
      },
    ],
  };
}

describe('Manifest validation & Ed25519 signing', () => {
  it('verifies a legitimately signed manifest regardless of JSON key ordering', () => {
    const { publicKey, privateKey } = makeTestKeyPair();
    const signed = signManifestPayload(makeSamplePayload(), privateKey);

    // Shuffle top-level keys to confirm canonical serialization
    const shuffled = {
      signature: signed.signature,
      files: signed.files,
      version: signed.version,
      packFile: signed.packFile,
      packSize: signed.packSize,
      packSha256: signed.packSha256,
      formatVersion: signed.formatVersion,
      releasedAt: signed.releasedAt,
      shellAbiVersion: signed.shellAbiVersion,
      minShellVersion: signed.minShellVersion,
      electronVersion: signed.electronVersion,
      releaseNotes: signed.releaseNotes,
    };

    const result = verifySignedManifest(shuffled, publicKey);
    expect(result.ok).toBe(true);
  });

  it('rejects any tampering or wrong public key', () => {
    const keysA = makeTestKeyPair();
    const keysB = makeTestKeyPair();
    const signed = signManifestPayload(makeSamplePayload(), keysA.privateKey);

    // Tampered version
    const tamperedVersion = { ...signed, version: '1.4.2' };
    expect(verifySignedManifest(tamperedVersion, keysA.publicKey).ok).toBe(false);

    // Wrong public key
    expect(verifySignedManifest(signed, keysB.publicKey).ok).toBe(false);

    // Corrupted signature
    const badSig = { ...signed, signature: Buffer.from('invalid').toString('base64') };
    expect(verifySignedManifest(badSig, keysA.publicKey).ok).toBe(false);
  });

  it('rejects path traversal and unsafe manifest paths', () => {
    expect(isSafeManifestRelPath('web-editor/assets/index.js')).toBe(true);
    expect(isSafeManifestRelPath('CLI.md')).toBe(true);

    expect(isSafeManifestRelPath('../evil.cjs')).toBe(false);
    expect(isSafeManifestRelPath('web-editor/../../evil.cjs')).toBe(false);
    expect(isSafeManifestRelPath('/etc/passwd')).toBe(false);
    expect(isSafeManifestRelPath('C:\\Windows\\system.ini')).toBe(false);
    expect(isSafeManifestRelPath('web-editor\\index.html')).toBe(false);
    expect(isSafeManifestRelPath('')).toBe(false);

    const { publicKey, privateKey } = makeTestKeyPair();
    const payload = makeSamplePayload();
    payload.files[0].path = '../escape.cjs';
    const signed = signManifestPayload(payload, privateKey);
    const res = verifySignedManifest(signed, publicKey);
    expect(res.ok).toBe(false);
  });

  it('compares semver versions accurately', () => {
    expect(compareSemver('1.4.1', '1.4.0')).toBeGreaterThan(0);
    expect(compareSemver('2.0.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareSemver('v1.4.0', '1.4.0')).toBe(0);
    expect(compareSemver('1.4.0', '1.4.0-beta.1')).toBeGreaterThan(0);
    expect(compareSemver('1.3.1', '1.4.0')).toBeLessThan(0);
  });
});
