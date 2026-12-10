/**
 * Embedded Ed25519 public key used by the immutable Electron shell to verify
 * `app-update-manifest.json` downloaded from GitHub Releases.
 *
 * Run `npm run updater:keygen` once to generate a real Ed25519 keypair:
 * - The public key is written here and committed to the repository.
 * - The private key MUST be stored ONLY as the GitHub Actions secret `UPDATE_SIGNING_PRIVATE_KEY`.
 */
export const EMBEDDED_UPDATE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAwV5cpVTVCJaMNF8o0GrfSA4VxQtzkB7ybfw/0FqL2og=
-----END PUBLIC KEY-----`;

export function isUpdatePublicKeyConfigured(pem: string): boolean {
  return (
    pem.includes('-----BEGIN PUBLIC KEY-----') &&
    pem.includes('-----END PUBLIC KEY-----')
  );
}

/**
 * Resolves the effective public key for manifest signature verification.
 * Environment override (`UISTUDIO_UPDATE_PUBLIC_KEY`) is strictly permitted only
 * in non-packaged dev/test runs so packaged binaries cannot be redirected by env vars.
 */
export function resolveUpdatePublicKey(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  if (!isPackaged) {
    const override = env.UISTUDIO_UPDATE_PUBLIC_KEY?.trim();
    if (override) {
      const normalized = override.replace(/\\n/g, '\n');
      if (isUpdatePublicKeyConfigured(normalized)) {
        return normalized;
      }
    }
  }
  return isUpdatePublicKeyConfigured(EMBEDDED_UPDATE_PUBLIC_KEY_PEM)
    ? EMBEDDED_UPDATE_PUBLIC_KEY_PEM
    : null;
}
