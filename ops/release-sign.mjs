#!/usr/bin/env node
// Offline release metadata signing tool. It never publishes or uploads.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash, createPublicKey } from 'node:crypto';
import {
  buildReleaseMetadata,
  generateDisposableSigningKey,
  signUpdateManifest,
} from '../dist/core/updates.js';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf('--' + name);
  return index >= 0 ? args[index + 1] : undefined;
};
const artifact = flag('artifact');
const version = flag('version');
const channel = flag('channel') ?? 'beta';
const platform = flag('platform') ?? 'linux';
const arch = flag('arch') ?? process.arch;
const out = flag('out') ?? 'artifacts/desktop/update.json';
if (!artifact || !version || !existsSync(artifact))
  throw Error('Usage: node ops/release-sign.mjs --artifact <path> --version <semver> --channel beta|stable --out <metadata.json>');
const manifest = buildReleaseMetadata({
  releaseVersion: version,
  channel,
  platform,
  arch,
  artifactPath: artifact,
  backendVersion: JSON.parse(readFileSync('package.json', 'utf8')).version,
  maxProtocol: 30,
  notes: 'SoroBox ' + version + ' ' + channel + ' ' + platform + '/' + arch,
});

let privateKey;
let keyId;
if (process.env.SOROBOX_RELEASE_SIGNING_KEY) {
  privateKey = readFileSync(process.env.SOROBOX_RELEASE_SIGNING_KEY, 'utf8');
  keyId = process.env.SOROBOX_RELEASE_KEY_ID;
  const publicKey = process.env.SOROBOX_RELEASE_PUBLIC_KEY;
  if (!publicKey || !createPublicKey(privateKey).equals(createPublicKey(publicKey)))
    throw Error('Signing key does not match the public key bundled with this release.');
  if (!keyId || keyId.startsWith('test-'))
    throw Error('Production signing requires SOROBOX_RELEASE_KEY_ID that is registered as a production publisher key (test- IDs are rejected).');
} else if (args.includes('--generate-test-key')) {
  // Isolated test pipeline only. The emitted metadata uses a disposable key ID
  // so production verifiers reject it.
  const disposable = generateDisposableSigningKey('test-pipeline-key');
  privateKey = disposable.privateKeyPem;
  keyId = disposable.keyId;
  const publicPath = out.replace(/\.json$/, '') + '.test-public.pem';
  writeFileSync(publicPath, disposable.publicKeyPem, { mode: 0o600 });
  console.error('WARNING: generated disposable test trust root at ' + publicPath + '; never trust in production.');
} else {
  throw Error(
    'Production signing is blocked: set SOROBOX_RELEASE_SIGNING_KEY to a protected private key path and SOROBOX_RELEASE_KEY_ID to the production publisher key ID. No key was found and nothing was signed.',
  );
}
const signed = signUpdateManifest(manifest, privateKey, keyId);
writeFileSync(out, JSON.stringify(signed, null, 2), { mode: 0o600 });
const digest = createHash('sha256').update(readFileSync(out)).digest('hex');
console.log(
  JSON.stringify(
    {
      metadata: out,
      metadataSha256: digest,
      keyId,
      testTrustRoot: keyId.startsWith('test-'),
      published: false,
      note: 'Metadata signed locally only; nothing was uploaded or published.',
    },
    null,
    2,
  ),
);
