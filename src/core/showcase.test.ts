import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { xdr, scValToNative } from '@stellar/stellar-sdk';

test('Reflector fixture preserves the exact testnet lastprice result and capture age', () => {
  const fixture = JSON.parse(readFileSync('contracts/reflector-btc-usd.json', 'utf8'));
  const quote = scValToNative(xdr.ScVal.fromXdr(fixture.resultXdr, 'base64'));
  assert.equal(quote.price, BigInt(fixture.price));
  assert.equal(quote.timestamp, BigInt(fixture.sourceTimestamp));
  assert.equal(fixture.observedAt - fixture.sourceTimestamp, 236);
  assert.equal(fixture.decimals, 14);
  assert.equal(fixture.simulationLedger, 6147617);
});
