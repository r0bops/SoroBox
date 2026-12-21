import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xdr } from '@stellar/stellar-sdk';
import { hostTrace } from './host-trace.js';

test('host frames require balanced diagnostic events and matching parent contract IDs', () => {
  const first = Buffer.alloc(32, 1);
  const second = Buffer.alloc(32, 2);
  const sym = xdr.ScVal.scvSymbol;
  function record(caller: Buffer | null, topics: xdr.ScVal[], host = true) {
    const event = new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      contractId: caller ? new xdr.ContractId(caller) : null,
      type: host ? xdr.ContractEventType.diagnostic : xdr.ContractEventType.contract,
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data: xdr.ScVal.scvVoid() })),
    });
    return new xdr.DiagnosticEvent({ inSuccessfulContractCall: true, event }).toXdr('base64');
  }
  const start = [sym('fn_call'), xdr.ScVal.scvBytes(first), sym('transfer')];
  const nested = [sym('fn_call'), xdr.ScVal.scvBytes(second), sym('__check_auth')];
  const events = [
    record(null, start),
    record(first, nested),
    record(second, [sym('fn_return'), sym('__check_auth')]),
    record(first, [sym('fn_return'), sym('transfer')]),
  ];
  const frames = hostTrace(events, 'example');
  assert.equal(frames.length, 2);
  assert.equal(frames[1]!.parentId, frames[0]!.id);
  assert.equal(frames[1]!.depth, 1);
  assert.deepEqual(hostTrace(events.slice(0, 3), 'example'), []);
  assert.deepEqual(hostTrace([events[0]!, record(second, nested), ...events.slice(2)], 'example'), []);
  assert.deepEqual(hostTrace([record(null, start, false), ...events.slice(1)], 'example'), []);
  assert.deepEqual(hostTrace(['malformed'], 'example'), []);
});
