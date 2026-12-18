import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenDisplay, tokenUnits } from './token-units.js';
import { atLedger } from './lab-values.js';

test('token amounts round trip exactly at and above JS numeric precision', () => {
  for (const decimals of [0, 7, 18, 38]) {
    for (const amount of ['0', '1', '9007199254740993', (2n ** 127n - 1n).toString()])
      assert.equal(tokenUnits(tokenDisplay(amount, decimals), decimals), amount);
  }
  assert.equal(tokenUnits('0.0000001', 7), '1');
  assert.equal(tokenDisplay('-10', 2), '-0.1');
  for (const invalid of ['0.001', '-1', '01', '3e9', '', (2n ** 127n).toString()])
    assert.throws(() => tokenUnits(invalid, 2));
  assert.throws(() => tokenUnits('1', 39));
  assert.deepEqual(atLedger({ type: 'u32', value: { ledgerPlus: 1000 } }, 500), {
    type: 'u32',
    value: '1500',
  });
  assert.throws(() => atLedger({ type: 'u32', value: { ledgerPlus: -1 } }, 500));
});
