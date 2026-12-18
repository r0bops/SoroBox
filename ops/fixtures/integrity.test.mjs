import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyFile, prerequisites, matchesInterface, missingPrerequisites } from './integrity.mjs';

test('fixture and dependency verification gates execution and keeps the checked bytes', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sorobox-integrity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'artifacts'));
  const pin = { path: 'artifacts/test.wasm', sha256: createHash('sha256').update('original').digest('hex') };
  const file = join(root, pin.path);
  writeFileSync(file, 'original');
  const verified = new Map([['A', verifyFile(root, pin)]]);
  writeFileSync(file, 'different');
  assert.equal(verified.get('A').toString(), 'original');
  assert.throws(() => verifyFile(root, pin), /mismatch/);
  const required = prerequisites('A', {
    dependencies: ['B'],
    sessions: [{ deployments: [{ fixture: 'C' }] }],
  });
  assert.deepEqual(missingPrerequisites(required, verified, []), ['B', 'C']);
  assert.deepEqual(missingPrerequisites(required, new Map(), []), ['A', 'B', 'C']);
  writeFileSync(join(root, 'outside'), 'original');
  symlinkSync('../outside', join(root, 'artifacts/link'));
  assert.throws(() => verifyFile(root, { ...pin, path: 'artifacts/link' }), /escapes/);
});

test('interface assertions fail on dropped, replaced, disabled or exposed methods', () => {
  const pins = JSON.parse(readFileSync('docs/stage-3/expected-interfaces.json'));
  for (const pin of Object.values(pins).filter((pin) => pin.accepted)) {
    const observed = {
      ...pin,
      deploymentEligible: true,
      functions: pin.callableNames.length,
      callable: pin.callableNames.length,
    };
    assert(matchesInterface(observed, pin));
    for (const delta of [
      { functions: 1000 },
      { callable: -1 },
      { deploymentEligible: false },
      { signatures: ['wrong'] },
      { hostCallbacks: ['unexpected'] },
      { callableNames: ['__check_auth'] },
    ]) {
      assert(!matchesInterface({ ...observed, ...delta }, pin));
    }
  }
});
