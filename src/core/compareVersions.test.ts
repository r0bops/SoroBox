import { scValToNative, xdr } from '@stellar/stellar-sdk';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareVersions, parseRegression, verifyRegression, type Regression } from './regression.js';
import { canonicalHash } from './fixture.js';

const sample = JSON.parse(readFileSync('fixtures/private-deposit.sorobox.json', 'utf8')) as Regression;
test('compareVersions replays the same inputs and checks the balance boundary', async () => {
  const { digest, ...payload } = sample;
  assert.equal(canonicalHash(payload), digest);
  const sides: string[] = [];
  const result = await compareVersions(sample, async (input, side) => {
    assert.equal(input, sample);
    sides.push(side);
    return sample.result[side];
  });
  assert.deepEqual(sides, ['original', 'fixed']);
  assert.deepEqual(result, sample.result);
});
test('compareVersions rejects a false positive, a changed clock and another failure', async () => {
  for (const override of [{ status: 'FAIL' }, { ledger: 9 }, { after: { account: '1', vault: '99' } }]) {
    await assert.rejects(
      compareVersions(sample, async (_, side) =>
        side === 'original' ? sample.result.original : { ...sample.result.fixed, ...override },
      ),
      /not proven|balance assertions/,
    );
  }
  await assert.rejects(
    compareVersions(sample, async (_, side) =>
      side === 'original' ? { ...sample.result.original, error: 'timeout' } : sample.result.fixed,
    ),
    /balance assertions/,
  );
  await assert.rejects(compareVersions({ ...sample, original: sample.fixed }), /distinct/);
  await assert.rejects(verifyRegression({ ...sample, original: sample.fixed }), /digest mismatch/);
});

test('judge:demo labels recorded evidence, fails closed for CI and rejects tampering', () => {
  const run = (args: string[], input?: string) =>
    spawnSync(process.execPath, ['ops/judge-demo.mjs', ...args], {
      // Deliberately run with no Docker binary, even on a prepared development machine.
      env: { ...process.env, PATH: '' },
      input,
      encoding: 'utf8',
    });
  const fallback = run([]);
  assert.equal(fallback.status, 0);
  assert.match(fallback.stderr, /docker compose up/);
  assert.match(fallback.stdout, /recorded evidence verified · no worker run/);
  assert.match(fallback.stdout, /Original FAIL[\s\S]*Fixed +PASS/);
  assert.match(fallback.stdout, /Ledger changes +0 → 2/);
  assert.equal(run(['--require-worker']).status, 1);
  const modified = run(['--recorded', '-'], JSON.stringify({ ...sample, fixed: sample.original }));
  assert.equal(modified.status, 1);
  assert.match(modified.stderr, /modified regression/);
});

test('missing reads, mismatched evidence and foreign networks are rejected before launching a worker', async () => {
  const check = async (change: (bundle: Regression) => void) => {
    const bad = structuredClone(sample);
    change(bad);
    const { digest, ...payload } = bad;
    let calls = 0;
    await assert.rejects(
      compareVersions(bad, async (_, side) => {
        calls++;
        return sample.result[side];
      }),
    );
    assert.equal(calls, 0);
    await assert.rejects(verifyRegression({ ...payload, digest: canonicalHash(payload) }));
  };
  await check((b) => {
    Reflect.deleteProperty(b, 'reads');
  });
  await check((b) => {
    b.reads.observations = [];
  });
  await check((b) => {
    b.reads.network.passphrase = 'other';
  });
  await check((b) => {
    b.reads.capture.sourceLedgerRange.min = 3;
  });
});

test('CLI accepts regression fixtures for inspection and requires explicit offline replay', () => {
  const path = 'fixtures/private-deposit.sorobox.json';
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ['dist/cli/main.js', ...args], { encoding: 'utf8' });
  for (const args of [
    ['run', path, '--check'],
    ['fixture', 'inspect', path],
    ['fixture', 'validate', path],
  ]) {
    const checked = cli(...args);
    assert.equal(checked.status, 0, checked.stderr);
    const report = JSON.parse(checked.stdout);
    assert.equal(report.execution, 'recorded-only');
    assert.equal(report.tx, sample.tx.hash);
    assert.equal(report.digest, sample.digest);
  }
  assert.match(cli('run', path).stderr, /--offline/);
});

test('official testnet proof binds the deployed vault, previous ledger, event and 100-share return', () => {
  const file = readFileSync('web/public/failed-tx.sorobox.json', 'utf8');
  const { tx, origin, result, original, fixed } = parseRegression(JSON.parse(file));
  assert.doesNotMatch(file, /"metadataXdr"/);
  assert.equal(tx.hash, 'd568c20f4d1a1c97d31274be0cc7893e4fe1753f9103520a8f0095cb16aff282');
  assert.equal(tx.contract, 'CC54MZHVZBWRTX5YGNNPRXEHYOINTZPXGRDEYQEHXFVZYTDIAMT2V6UD');
  assert.equal(tx.fn, 'deposit_min');
  assert.ok(origin.kind === 'testnet' && origin.history);
  assert.equal(origin.ledger, 6477629);
  assert.equal(result.original.ledger, origin.ledger - 1);
  assert.equal(result.original.writes, 0);
  assert.match(result.original.error!, /non-existent contract function/);
  assert.equal(original, readFileSync('contracts/wasm/sorobox_vault.wasm', 'base64'));
  assert.equal(fixed, readFileSync('contracts/wasm/sorobox_vault_min.wasm', 'base64'));
  assert.equal(scValToNative(xdr.ScVal.fromXdr(result.fixed.returnXdr!, 'base64')), 100n);
  assert.ok(result.fixed.events?.some((e) => e.decoded.includes('deposit_accepted')));
});

test('unknown commands include both proof and gated deployment usage', () => {
  const result = spawnSync(process.execPath, ['dist/cli/main.js', 'unknown'], { encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /prove <hash>.*testnet deploy.*--submit/);
});
