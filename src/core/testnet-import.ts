import { createHash } from 'node:crypto';
import { Contract, StrKey, xdr } from '@stellar/stellar-sdk';
import { DEFAULT_PUBLIC_RPC, PublicReadClient } from './public-rpc.js';
import type { PlaygroundService } from './playground-service.js';
import { PlaygroundError } from './playground-errors.js';
import { rpcFailure } from './regression-errors.js';
import { check } from './lab-values.js';

type Batch = { latestLedger: number; entries?: { key: string; xdr: string }[] };

export function executable(batch: Batch, key: string, address: string) {
  const value = batch.entries?.find((row) => row.key === key)?.xdr;
  check(value, 'No active contract instance at this testnet address.');
  const data = xdr.LedgerEntryData.fromXdr(value, 'base64');
  check(
    data.type === 'contractData' &&
      data.contractData.contract.type === 'scAddressTypeContract' &&
      StrKey.encodeContract(Buffer.from(data.contractData.contract.contractId.value)) === address &&
      data.contractData.key.type === 'scvLedgerKeyContractInstance' &&
      data.contractData.durability === xdr.ContractDataDurability.persistent &&
      data.contractData.val.type === 'scvContractInstance',
    'Invalid contract instance.',
  );
  const code = data.contractData.val.value.executable;
  check(code.type === 'contractExecutableWasm', 'Native asset contracts have no WASM to import.');
  return Buffer.from(code.value.value).toString('hex');
}

// Only the fixed testnet reader can supply executable bytes. Re-read the
// instance alongside its code to catch an upgrade between the two reads.
export async function readTestnetCode(
  contract: unknown,
  reader: Pick<PublicReadClient, 'call'> = new PublicReadClient({ url: DEFAULT_PUBLIC_RPC }),
) {
  check(
    typeof contract === 'string' && StrKey.isValidContract(contract),
    'Enter a valid Stellar contract address.',
  );
  const instance = new Contract(contract).getFootprint().toXdr('base64');
  try {
    const digest = executable(
      await reader.call<Batch>('getLedgerEntries', { keys: [instance] }),
      instance,
      contract,
    );
    const codeKey = xdr.LedgerKey.contractCode(
      new xdr.LedgerKeyContractCode({ hash: Buffer.from(digest, 'hex') }),
    ).toXdr('base64');
    const batch = await reader.call<Batch>('getLedgerEntries', { keys: [instance, codeKey] });
    check(
      executable(batch, instance, contract) === digest &&
        Number.isSafeInteger(batch.latestLedger) &&
        batch.latestLedger > 0,
      'Contract code changed. Import again.',
    );
    const code = batch.entries?.find((row) => row.key === codeKey);
    check(code, 'The contract code is missing or archived.');
    const data = xdr.LedgerEntryData.fromXdr(code.xdr, 'base64');
    check(
      data.type === 'contractCode' && Buffer.from(data.contractCode.hash.value).toString('hex') === digest,
      'Invalid WASM code response.',
    );
    const bytes = Buffer.from(data.contractCode.code);
    check(createHash('sha256').update(bytes).digest('hex') === digest, 'Contract code digest mismatch.');
    return { contract, bytes, digest, ledger: batch.latestLedger };
  } catch (err) {
    if (err instanceof PlaygroundError) throw err;
    throw new PlaygroundError(
      'BAD_REQUEST',
      422,
      rpcFailure(err, false) ?? 'Could not load the contract from Stellar testnet.',
      'Check testnet access and try again.',
    );
  }
}

export async function importTestnet(service: PlaygroundService, address: unknown, reader?: Pick<PublicReadClient, 'call'>) {
  const { contract, bytes, digest, ledger } = await readTestnetCode(address, reader);
  const { artifact } = await service.saveArtifact(bytes, 'testnet-' + contract.slice(0, 10) + '.wasm');
  return { contract, artifactId: artifact.id, digest, ledger };
}
