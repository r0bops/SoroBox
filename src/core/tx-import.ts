import { Address, Transaction } from '@stellar/stellar-sdk';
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

export async function importFailedTx(
  value: unknown,
  reader: Pick<PublicReadClient, 'call'> = new PublicReadClient({ url: DEFAULT_PUBLIC_RPC }),
) {
  const hash = txHash(value);
  const result = await reader.call<{ status: string; ledger: number; envelopeXdr: string }>(
    'getTransaction',
    { hash },
  );
  if (result.status === 'NOT_FOUND')
    throw Error('Transaction unavailable. Check the testnet hash or RPC retention window.');
  if (result.status !== 'FAILED' || !Number.isSafeInteger(result.ledger) || result.ledger <= 0)
    throw Error('Only failed testnet transactions with a confirmed ledger are supported.');
  return { ...decodeInvocation(hash, result.envelopeXdr), ledger: result.ledger };
}
