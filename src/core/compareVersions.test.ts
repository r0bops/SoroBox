import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareVersions, verifyRegression, type Regression } from './regression.js';
import { canonicalHash } from './fixture.js';

const sample = JSON.parse(readFileSync('web/public/failed-tx.sorobox.json', 'utf8')) as Regression;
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
