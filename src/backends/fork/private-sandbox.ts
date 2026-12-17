import { createHash } from 'node:crypto';
import {
  Account,
  Address,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { RpcError } from '../../core/errors.js';
import { sleep } from '../../core/docker.js';
import type { ForkWorker } from './worker.js';

export interface Invocation {
  xdr: string | null;
  native: unknown;
  minResourceFee: string | null;
  events: number | null;
  latestLedger: number | null;
  authEntries: number;
  transactionData: string | null;
}

export interface Receipt {
  hash: string;
  status: 'SUCCESS';
  ledger: number | null;
  createdAt: string | null;
  returnXdr: string | null;
  returnValue: unknown;
  appliedChanges: number | null;
  resultXdrPresent: boolean;
  resultMetaXdrPresent: boolean;
}

export interface DeployResult {
  upload: Receipt;
  deploy: Receipt;
  contractId: string;
  wasmSha256: string;
  wasmHashHex: string;
  codeEntryFound: boolean;
  instanceEntryFound: boolean;
}

interface SimulateResponse {
  results?: Array<{ xdr?: string; auth?: string[] }>;
  error?: string;
  minResourceFee?: string;
  events?: string[];
  latestLedger?: number;
  transactionData?: string;
}

interface SendTransactionResponse {
  status: 'SUCCESS' | 'ERROR';
  hash: string;
  errorMessage?: string;
  appliedChanges?: number;
}

interface GetTransactionResponse {
  status: 'SUCCESS' | 'FAILED' | 'NOT_FOUND';
  ledger?: number;
  createdAt?: string;
  returnValueXdr?: string;
  resultXdr?: string;
  resultMetaXdr?: string;
  errorMessage?: string;
  appliedChanges?: number;
}

interface LedgerEntriesResponse {
  entries?: Array<{ key: string; xdr: string }>;
}

export class PrivateSandbox {
  constructor(
    readonly worker: ForkWorker,
    readonly keypair: Keypair,
    readonly networkPassphrase: string,
  ) {}

  get source(): string {
    return this.keypair.publicKey();
  }

  async fund(amountStroops = '10000000000'): Promise<Record<string, unknown>> {
    const result = await this.worker.call<Record<string, unknown>>('fork_setBalance', {
      account: this.source,
      amount: amountStroops,
    });
    if (result.ok !== true) throw new Error(`fork_setBalance failed: ${JSON.stringify(result)}`);
    return result;
  }

  async sequence(): Promise<string> {
    const key = xdr.LedgerKey.account(
      new xdr.LedgerKeyAccount({ accountId: this.keypair.xdrAccountId() }),
    );
    const entries = await this.worker.call<LedgerEntriesResponse>('getLedgerEntries', {
      keys: [key.toXdr('base64')],
    });
    const entry = entries.entries?.[0];
    if (!entry) return '0';
    const data = xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64');
    if (data.type !== 'account') {
      throw new Error(`source account entry has unexpected type ${data.type}`);
    }
    return data.account.seqNum.toString();
  }

  private async transaction(operation: xdr.Operation) {
    const source = new Account(this.source, await this.sequence());
    return new TransactionBuilder(source, {
      fee: '100',
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(operation)
      .setTimeout(30)
      .build();
  }

  async simulate(operation: xdr.Operation): Promise<Invocation> {
    const txn = await this.transaction(operation);
    const simulation = await this.worker.call<SimulateResponse>('simulateTransaction', {
      transaction: txn.toXDR(),
    });
    if (simulation.error) {
      throw new RpcError(`simulation failed: ${simulation.error}`, undefined, simulation);
    }
    return this.decodeInvocation(simulation);
  }

  async apply(operation: xdr.Operation): Promise<Receipt> {
    const txn = await this.transaction(operation);
    const send = await this.worker.call<SendTransactionResponse>('sendTransaction', {
      transaction: txn.toXDR(),
    });
    if (send.status !== 'SUCCESS') {
      throw new RpcError(
        `private apply failed: ${send.errorMessage ?? 'unknown host error'}`,
        undefined,
        send,
      );
    }

    let receipt: GetTransactionResponse | null = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      receipt = await this.worker.call<GetTransactionResponse>('getTransaction', {
        hash: send.hash,
      });
      if (receipt.status !== 'NOT_FOUND') break;
      await sleep(100);
    }
    if (!receipt) throw new Error(`no receipt for ${send.hash}`);
    if (receipt.status !== 'SUCCESS') {
      throw new RpcError(
        `private receipt ${send.hash} is ${receipt.status}: ${receipt.errorMessage ?? ''}`,
        undefined,
        receipt,
      );
    }
    const decoded = this.decodeReturn(receipt.returnValueXdr);
    return {
      hash: send.hash,
      status: 'SUCCESS',
      ledger: receipt.ledger ?? null,
      createdAt: receipt.createdAt ?? null,
      returnXdr: decoded.xdr,
      returnValue: decoded.native,
      appliedChanges: receipt.appliedChanges ?? send.appliedChanges ?? null,
      resultXdrPresent: Boolean(receipt.resultXdr),
      resultMetaXdrPresent: Boolean(receipt.resultMetaXdr),
    };
  }

  async deploy(wasm: Buffer, salt: Buffer, constructorArgs: xdr.ScVal[] = []): Promise<DeployResult> {
    if (salt.length !== 32) throw new Error('deployment salt must be 32 bytes');
    const wasmHash = createHash('sha256').update(wasm).digest();
    const upload = await this.apply(Operation.uploadContractWasm({ wasm }));

    const codeKey = xdr.LedgerKey.contractCode(
      new xdr.LedgerKeyContractCode({ hash: wasmHash }),
    );
    const codeEntries = await this.worker.call<LedgerEntriesResponse>('getLedgerEntries', {
      keys: [codeKey.toXdr('base64')],
    });
    const codeEntryFound = (codeEntries.entries?.length ?? 0) > 0;
    if (!codeEntryFound) throw new Error('uploaded WASM hash was not found in worker state');

    const deploy = await this.apply(
      Operation.createCustomContract({
        address: new Address(this.source),
        wasmHash,
        salt,
        constructorArgs,
      }),
    );
    const contractId = String(deploy.returnValue);
    if (!/^C[A-Z0-9]{55}$/.test(contractId)) {
      throw new Error(`createCustomContract returned an unexpected value: ${String(deploy.returnValue)}`);
    }
    const instanceEntryFound = await this.instanceExists(contractId);
    if (!instanceEntryFound) throw new Error(`deployed contract instance ${contractId} was not found`);

    return {
      upload,
      deploy,
      contractId,
      wasmSha256: wasmHash.toString('hex'),
      wasmHashHex: wasmHash.toString('hex'),
      codeEntryFound,
      instanceEntryFound,
    };
  }

  async invokeRead(contractId: string, fn: string, args: xdr.ScVal[] = []): Promise<Invocation> {
    return this.simulate(new Contract(contractId).call(fn, ...args));
  }

  async simulateWrite(contractId: string, fn: string, args: xdr.ScVal[] = []): Promise<Invocation> {
    return this.simulate(new Contract(contractId).call(fn, ...args));
  }

  async invokeWrite(
    contractId: string,
    fn: string,
    args: xdr.ScVal[] = [],
  ): Promise<{ simulation: Invocation; receipt: Receipt }> {
    const operation = new Contract(contractId).call(fn, ...args);
    const simulation = await this.simulate(operation);
    const receipt = await this.apply(operation);
    return { simulation, receipt };
  }

  async instanceExists(contractId: string): Promise<boolean> {
    const footprint = new Contract(contractId).getFootprint();
    const entries = await this.worker.call<LedgerEntriesResponse>('getLedgerEntries', {
      keys: [footprint.toXdr('base64')],
    });
    return (entries.entries?.length ?? 0) > 0;
  }

  u64(value: bigint | number | string): xdr.ScVal {
    return nativeToScVal(BigInt(value), { type: 'u64' });
  }

  private decodeInvocation(simulation: SimulateResponse): Invocation {
    const result = simulation.results?.[0];
    const decoded = this.decodeReturn(result?.xdr);
    return {
      xdr: decoded.xdr,
      native: decoded.native,
      minResourceFee: simulation.minResourceFee ?? null,
      events: simulation.events?.length ?? null,
      latestLedger: simulation.latestLedger ?? null,
      authEntries: result?.auth?.length ?? 0,
      transactionData: simulation.transactionData ?? null,
    };
  }

  private decodeReturn(valueXdr?: string): { native: unknown; xdr: string | null } {
    if (!valueXdr) return { native: null, xdr: null };
    const scval = xdr.ScVal.fromXdr(valueXdr, 'base64');
    return { native: scValToNative(scval), xdr: valueXdr };
  }
}
