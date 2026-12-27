// A fresh clone only needs Node for recorded verification. CI can require
// both private executions with --require-worker.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';

const pinned = 'e58bb54f675842779bbf531ed23b20054e70e64efd6e409a7eba4aa295a2c353';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8', timeout: 10000 });
const delta = (a, b) =>
  a == null || b == null ? 'unavailable' : (BigInt(b) >= BigInt(a) ? '+' : '') + (BigInt(b) - BigInt(a));

function print(bundle, mode) {
  const { original: a, fixed: b } = bundle.result;
  console.log('SoroBox  ·  Failed TX → Proven Fix  ·  ' + mode);
  console.log('TX (' + bundle.origin.kind + ')  ' + bundle.tx.hash);
  const state =
    bundle.origin.kind === 'private'
      ? 'private ledger'
      : bundle.origin.history
        ? 'previous ledger'
        : 'captured at reproduction, ledger';
  if (bundle.origin.kind === 'testnet') console.log('Failed on testnet ledger ' + bundle.origin.ledger);
  console.log('Call  ' + bundle.tx.fn + '  ·  ' + state + ' ' + a.ledger);
  console.log('Original FAIL  ' + a.sha256.slice(0, 12) + '  ' + a.error.split('\n')[0]);
  console.log('Fixed    PASS  ' + b.sha256.slice(0, 12));
  for (const [key, label] of [
    ['cpu', 'CPU instructions'],
    ['memory', 'Memory bytes'],
    ['writes', 'Ledger changes'],
  ])
    console.log(
      label.padEnd(17) +
        ' ' +
        (a[key] ?? 'n/a') +
        ' → ' +
        (b[key] ?? 'n/a') +
        '  (' +
        delta(a[key], b[key]) +
        ')',
    );
  console.log('Storage entries changed  ' + a.storage.length + ' → ' + b.storage.length);
  if (b.after)
    console.log(
      'Storage  account ' +
        a.after.account +
        ' → ' +
        b.after.account +
        '  ·  vault ' +
        a.after.vault +
        ' → ' +
        b.after.vault,
    );
  console.log('Verified  ·  no public submission');
}

async function main() {
  const args = process.argv.slice(2);
  const required = args.includes('--require-worker');
  const recorded = args.includes('--recorded');
  const files = args.filter((arg) => !['--recorded', '--require-worker'].includes(arg));
  if (files.length > 1 || files.some((f) => f.startsWith('-') && f !== '-') || (recorded && required))
    throw Error('Usage: npm run judge:demo -- [--recorded | --require-worker] [regression.json]');
  const file = files[0] ?? 'web/public/failed-tx.sorobox.json';
  if (file !== '-' && statSync(file).size > 32 * 1024 * 1024) throw Error('Regression exceeds 32 MiB.');
  const raw = readFileSync(file === '-' ? 0 : file, 'utf8');
  const bundle = JSON.parse(raw);
  const { digest, ...payload } = bundle;
  const stable = JSON.stringify(payload, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, v[key]]),
        )
      : v,
  );
  if (
    raw.length > 32 * 1024 * 1024 ||
    bundle.format !== 'sorobox-regression' ||
    bundle.version !== 1 ||
    sha(stable) !== digest ||
    (!files.length && digest !== pinned)
  )
    throw Error('Invalid or modified regression evidence.');
  const inside = process.env.SOROBOX_COMPOSE === '1';
  let missing = '';
  if (!recorded) {
    if (docker('info', '--format', '{{.ServerVersion}}').status !== 0)
      missing = 'Docker is unavailable. Start Docker and verify docker info.';
    else if (!inside && docker('compose', 'ps', '--status', 'running', '-q', 'sorobox').stdout?.trim()) {
      const exec = spawnSync(
        'docker',
        ['compose', 'exec', '-T', 'sorobox', 'node', 'ops/judge-demo.mjs', '--require-worker', '-'],
        { input: raw, stdio: ['pipe', 'inherit', 'inherit'], timeout: 240000 },
      );
      process.exitCode = exec.status ?? 1;
      return;
    } else {
      if (inside) (await import('./compose-runtime.mjs')).prepareCompose();
      try {
        accessSync(
          process.env.SOROBOX_PLAYGROUND_FORK_BIN ?? '.cache/fork30/target/debug/soroban-fork',
          constants.X_OK,
        );
      } catch {
        missing = 'Protocol 30 worker missing.';
      }
      if (!existsSync('dist/core/regression.js') || !existsSync('node_modules/@stellar/stellar-sdk'))
        missing = 'Local build missing.';
      if (
        !missing &&
        docker(
          'image',
          'inspect',
          process.env.SOROBOX_WORKER_IMAGE ?? 'postgres:16',
          process.env.SOROBOX_RELAY_IMAGE ?? 'node:24-alpine',
        ).status !== 0
      )
        missing = 'Docker worker images missing.';
    }
  }
  if (missing || recorded) {
    if (missing)
      console.error(missing + ' Run docker compose up and then npm run judge:demo -- --require-worker.');
    if (required || digest !== pinned) throw Error('A private worker is required to verify this run.');
    print(bundle, 'recorded evidence verified · no worker run');
    return;
  }
  const { verifyRegression } = await import('../dist/core/regression.js');
  await verifyRegression(bundle);
  print(bundle, 'offline worker replay · 0 upstream requests');
}
main().catch((error) => {
  console.error('Judge verification failed: ' + error.message);
  process.exitCode = 1;
});
