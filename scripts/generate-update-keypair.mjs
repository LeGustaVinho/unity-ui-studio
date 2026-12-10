#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const publicKeyFile = path.join(
  repoRoot,
  'packages',
  'desktop',
  'src',
  'updater',
  'publicKey.ts'
);

const shouldWrite = process.argv.includes('--write');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const trimmedPub = publicKey.trim();
const trimmedPriv = privateKey.trim();

if (shouldWrite) {
  const source = fs.readFileSync(publicKeyFile, 'utf8');
  const updated = source.replace(
    /export const EMBEDDED_UPDATE_PUBLIC_KEY_PEM = `[\s\S]*?`;/,
    `export const EMBEDDED_UPDATE_PUBLIC_KEY_PEM = \`${trimmedPub}\`;`
  );
  if (updated === source) {
    console.error('Could not locate EMBEDDED_UPDATE_PUBLIC_KEY_PEM in publicKey.ts');
    process.exit(1);
  }
  fs.writeFileSync(publicKeyFile, updated, 'utf8');
  console.log(`Updated public key in ${path.relative(repoRoot, publicKeyFile)}\n`);
} else {
  console.log('=== PUBLIC KEY (commit to packages/desktop/src/updater/publicKey.ts) ===');
  console.log('Tip: re-run with `npm run updater:keygen -- --write` to update publicKey.ts automatically.\n');
  console.log(trimmedPub);
  console.log('');
}

console.log('=== PRIVATE KEY (NEVER commit! Store ONLY as GitHub Secret UPDATE_SIGNING_PRIVATE_KEY) ===\n');
console.log(trimmedPriv);
console.log('\nGitHub Settings -> Secrets and variables -> Actions -> New repository secret:');
console.log('  Name:  UPDATE_SIGNING_PRIVATE_KEY');
console.log('  Value: (paste the entire PRIVATE KEY block above, including BEGIN/END lines)');
