import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xdr, Address, SorobanDataBuilder } from '@stellar/stellar-sdk';
import { decodeEvidence } from './lab-debug.js';

test('simulation diagnostics preserve typed values, requested call trees, footprint and raw XDR', () => {
  const fn = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
    new xdr.InvokeContractArgs({
      contractAddress: Address.contract(Buffer.alloc(32)).toScAddress(),
      functionName: 'transfer',
      args: [],
    }),
  );
  const child = new xdr.SorobanAuthorizedInvocation({ function: fn, subInvocations: [] });
  const rootInvocation = new xdr.SorobanAuthorizedInvocation({ function: fn, subInvocations: [child] });
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation,
  }).toXdr('base64');
  const event = new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(),
    contractId: null,
    type: xdr.ContractEventType.diagnostic,
    body: xdr.ContractEventBody.v0(
      new xdr.ContractEventV0({ topics: [xdr.ScVal.scvSymbol('log')], data: xdr.ScVal.scvString('trace') }),
    ),
  });
  const raw = new xdr.DiagnosticEvent({ inSuccessfulContractCall: true, event }).toXdr('base64');
  const records = decodeEvidence({
    events: [raw],
    auth: [auth],
    transactionData: new SorobanDataBuilder().build().toXdr('base64'),
    result: xdr.ScVal.scvI32(7).toXdr('base64'),
  });
  assert.deepEqual(JSON.parse(records[0]!.decoded), { i32: 7 });
  assert.match(records[1]!.decoded, /read_write/);
  assert.equal(
    JSON.parse(records[2]!.decoded).root_invocation.sub_invocations[0].function.contract_fn.function_name,
    'transfer',
  );
  assert.match(records[3]!.decoded, /trace/);
  assert.equal(records[3]!.raw, raw);
});
test('optional XDR diagnostics respect report limits and tolerate malformed messages', () => {
  const records = decodeEvidence({ auth: ['!'], events: Array(100).fill('x'.repeat(17000)) });
  assert.match(records[0]!.decoded, /Could not decode/);
  assert.equal(records.length, 9);
  assert.equal(records[1]!.raw, undefined);
});
