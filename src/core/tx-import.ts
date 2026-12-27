import { Address, Transaction, StrKey, xdr } from '@stellar/stellar-sdk';
import { DEFAULT_PUBLIC_RPC, PublicReadClient, TESTNET_PASSPHRASE } from './public-rpc.js';

export function txHash(value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/i.test(value))
    throw Error('Paste a 64-character Stellar transaction hash.');
  return value.toLowerCase();
}

// Keep the invocation and the testnet hash. Never export envelope signatures
// or pass an imported transaction to a public submission client.
export function decodeInvocation(hash: string, envelope: string) {
  if (typeof envelope !== 'string' || envelope.length > 160_000)
    throw Error('Invalid transaction envelope.');
  const tx = new Transaction(envelope, TESTNET_PASSPHRASE);
  if (Buffer.from(tx.hash()).toString('hex') !== txHash(hash)) throw Error('Transaction hash mismatch.');
  const [op] = tx.operations;
  if (
    !StrKey.isValidEd25519PublicKey(tx.source) ||
    tx.operations.length !== 1 ||
    op?.type !== 'invokeHostFunction' ||
    op.func.type !== 'hostFunctionTypeInvokeContract' ||
    (op.source && op.source !== tx.source)
  )
    throw Error('Choose a single Soroban contract call with the transaction source as caller.');
  const call = op.func.invokeContract;
  tx.signatures.length = 0;
  return {
    hash: txHash(hash),
    contract: Address.fromScAddress(call.contractAddress).toString(),
    fn: call.functionName.toString(),
    args: call.args.map((arg) => arg.toXdr('base64')),
    source: tx.source,
    envelope: tx.toXDR(),
  };
}

// A rejected envelope (wrong sequence, fee or signature) is not evidence of
// a failed contract. Inspect the operation result before starting a worker.
export function assertInvocationFailure(resultXdr: unknown) {
  if (typeof resultXdr !== 'string' || !resultXdr || resultXdr.length > 160_000)
    throw Error('Transaction result is unavailable.');
  const { result } = xdr.TransactionResult.fromXdr(resultXdr, 'base64');
  const op = result.type === 'txFailed' && result.results.length === 1 ? result.results[0] : undefined;
  if (
    op?.type !== 'opInner' ||
    op.tr.type !== 'invokeHostFunction' ||
    !['invokeHostFunctionTrapped', 'invokeHostFunctionResourceLimitExceeded'].includes(
      op.tr.invokeHostFunctionResult.type,
    )
  )
    throw Error(
      'Only failed contract executions are supported. Check the transaction fee, signature or admission result.',
    );
}

export async function importFailedTx(
  value: unknown,
  reader: Pick<PublicReadClient, 'call'> = new PublicReadClient({ url: DEFAULT_PUBLIC_RPC }),
) {
  const hash = txHash(value);
  const result = await reader.call<{
    status: string;
    ledger: number;
    envelopeXdr: string;
    resultXdr: string;
  }>('getTransaction', { hash });
  if (result.status === 'NOT_FOUND')
    throw Error('Transaction unavailable. Check the testnet hash or RPC retention window.');
  if (result.status !== 'FAILED' || !Number.isSafeInteger(result.ledger) || result.ledger <= 0)
    throw Error('Only failed testnet transactions with a confirmed ledger are supported.');
  assertInvocationFailure(result.resultXdr);
  return {
    ...decodeInvocation(hash, result.envelopeXdr),
    ledger: result.ledger,
    resultXdr: result.resultXdr,
  };
}
