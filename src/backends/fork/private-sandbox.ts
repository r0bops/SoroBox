import { createHash } from 'node:crypto';
import {
  authorizeEntry,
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
  authList?: string[];
  eventList?: string[];
  costCpuInsns?: string | null;
  costMemBytes?: string | null;
}

export interface Receipt {
  hash: string;
  status: 'SUCCESS';
  ledger: number | null;
  createdAt: string | null;
  returnXdr: string | null;
  returnValue: unknown;
  appliedChanges: number | null;
  resultXdr?: string;
  resultMetaXdr?: string;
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
  codeIdentity?: string | null;
}

interface SimulateResponse {
  results?: Array<{ xdr?: string; auth?: string[] }>;
  error?: string;
  minResourceFee?: string;
  events?: string[];
  latestLedger?: number;
  transactionData?: string;
  cost?: { cpuInsns?: string; memBytes?: string };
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
    private readonly cosigner?: Keypair,
    private readonly weighted: ReadonlyMap<string, Keypair> = new Map(),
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
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: this.keypair.xdrAccountId() }));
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

  private async transaction(operation: xdr.Operation, signers?: string[]) {
    const source = new Account(this.source, await this.sequence());
    const transaction = new TransactionBuilder(source, {
      fee: '100',
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(operation)
      .setTimeout(30)
      .build();
    if (this.keypair.canSign()) transaction.sign(this.keypair);
    if (this.cosigner) transaction.sign(this.cosigner);
    const selected = signers ?? [...this.weighted.keys()];
    if (selected.length !== new Set(selected).size) throw Error('Select each signer only once.');
    for (const name of selected) {
      const key = this.weighted.get(name);
      if (!key) throw Error('Choose a signer from the active policy.');
      transaction.sign(key);
    }
    return transaction;
  }

  // Discover the exact authorization trees on a throwaway host. Only keys
  // explicitly selected by name may sign, and the worker enforces the
  // resulting entries on both simulation and apply.
  async authorize(operation: xdr.Operation, actors: Keypair[], wallet?: {
    address: string;
    entries: (entry: xdr.SorobanAuthorizationEntry, expires: number, passphrase: string) => Promise<xdr.SorobanAuthorizationEntry[]>;
  }): Promise<xdr.Operation> {
    if (!this.keypair.canSign() || this.cosigner || this.weighted.size ||
        operation.body.type !== 'invokeHostFunction')
      throw Error('Address credentials require a private source-signature environment.');
    const txn = await this.transaction(operation);
    const discovery = await this.worker.call<SimulateResponse>('simulateTransaction', {
      transaction: txn.toXDR(), soroboxDiscoverAuth: true,
    });
    if (discovery.error || !discovery.latestLedger)
      throw new RpcError('Credential discovery failed: ' + (discovery.error ?? 'missing ledger'), undefined, discovery);
    const keys = new Map(actors.map(key => [key.publicKey(), key]));
    const auth: xdr.SorobanAuthorizationEntry[] = [];
    const used = new Set<string>();
    for (const raw of discovery.results?.[0]?.auth ?? []) {
      const entry = xdr.SorobanAuthorizationEntry.fromXdr(raw, 'base64');
      const cred = entry.credentials;
      if (cred.type === 'sorobanCredentialsSourceAccount') { auth.push(entry); continue; }
      if (cred.type !== 'sorobanCredentialsAddress') continue;
      const address = Address.fromScAddress(cred.address.address).toString();
      if (address === wallet?.address) {
        used.add(address);
        auth.push(...await wallet.entries(entry, discovery.latestLedger + 12, this.networkPassphrase));
        continue;
      }
      const key = keys.get(address);
      if (!key) continue;
      used.add(address);
      auth.push(await authorizeEntry(entry, key, discovery.latestLedger + 12, this.networkPassphrase));
    }
    if (used.size !== keys.size + (wallet ? 1 : 0)) throw Error('An additional actor was not requested by this invocation.');
    return new xdr.Operation({
      sourceAccount: null,
      body: xdr.OperationBody.invokeHostFunction(new xdr.InvokeHostFunctionOp({
        hostFunction: operation.body.invokeHostFunctionOp.hostFunction, auth,
      })),
    });
  }

  async simulate(operation: xdr.Operation, omitSignature = false, signers?: string[]): Promise<Invocation> {
    const txn = await this.transaction(operation, signers);
    // Negative tests remove only the second signature in a two-of-two run.
    if (omitSignature) txn.signatures.length = this.cosigner ? 1 : 0;
    const simulation = await this.worker.call<SimulateResponse>('simulateTransaction', {
      transaction: txn.toXDR(),
    });
    if (simulation.error) {
      throw new RpcError(`simulation failed: ${simulation.error}`, undefined, simulation);
    }
    return this.decodeInvocation(simulation);
  }

  async apply(operation: xdr.Operation, signers?: string[]): Promise<Receipt> {
    const txn = await this.transaction(operation, signers);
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
      resultXdr: receipt.resultXdr,
      resultMetaXdr: receipt.resultMetaXdr,
      resultXdrPresent: Boolean(receipt.resultXdr),
      resultMetaXdrPresent: Boolean(receipt.resultMetaXdr),
    };
  }

  async uploadWasm(
    wasm: Buffer,
  ): Promise<{ receipt: Receipt; wasmHash: Buffer; wasmSha256: string; codeEntryFound: boolean }> {
    const wasmHash = createHash('sha256').update(wasm).digest();
    const upload = await this.apply(Operation.uploadContractWasm({ wasm }));
    const codeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: wasmHash }));
    const codeEntries = await this.worker.call<LedgerEntriesResponse>('getLedgerEntries', {
      keys: [codeKey.toXdr('base64')],
    });
    const codeEntryFound = (codeEntries.entries?.length ?? 0) > 0;
    if (!codeEntryFound) throw new Error('uploaded WASM hash was not found in worker state');
    return { receipt: upload, wasmHash, wasmSha256: wasmHash.toString('hex'), codeEntryFound };
  }

  async createCustomContract(
    wasmHash: Buffer,
    salt: Buffer,
    constructorArgs: xdr.ScVal[] = [],
  ): Promise<{ receipt: Receipt; contractId: string; instanceEntryFound: boolean }> {
    if (wasmHash.length !== 32) throw new Error('WASM hash must be 32 bytes');
    if (salt.length !== 32) throw new Error('deployment salt must be 32 bytes');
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
    return { receipt: deploy, contractId, instanceEntryFound };
  }

  async deploy(wasm: Buffer, salt: Buffer, constructorArgs: xdr.ScVal[] = []): Promise<DeployResult> {
    const { receipt: upload, wasmHash, wasmSha256, codeEntryFound } = await this.uploadWasm(wasm);
    const created = await this.createCustomContract(wasmHash, salt, constructorArgs);
    const codeIdentity = await this.codeIdentity(created.contractId);
    return {
      upload,
      deploy: created.receipt,
      contractId: created.contractId,
      wasmSha256,
      wasmHashHex: wasmHash.toString('hex'),
      codeEntryFound,
      instanceEntryFound: created.instanceEntryFound,
      codeIdentity,
    };
  }

  /** Read the active WASM SHA-256 identity for a contract instance from the worker. */
  async codeIdentity(contractId: string): Promise<string | null> {
    const footprint = new Contract(contractId).getFootprint();
    const entries = await this.worker.call<LedgerEntriesResponse>('getLedgerEntries', {
      keys: [footprint.toXdr('base64')],
    });
    const entry = entries.entries?.[0];
    if (!entry) return null;
    const data = xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64') as unknown as {
      type?: string;
      contractData?: { val?: unknown };
    };
    if (data.type !== 'contractData' || !data.contractData) {
      throw new Error(`contract instance entry has unexpected type ${String(data.type)}`);
    }
    const scVal = data.contractData.val as unknown as { type?: string; value?: unknown };
    if (scVal?.type !== 'scvContractInstance') {
      throw new Error(`contract instance value has unexpected type ${String(scVal?.type)}`);
    }
    const instance = scVal.value as { executable?: unknown } | undefined;
    const executable = instance?.executable as Record<string, unknown> | undefined;
    if (!executable) throw new Error('contract instance is missing executable');
    const execType = String(executable.type ?? '');
    if (!/contractExecutableWasm/i.test(execType)) return null;
    const raw = executable.wasmHash ?? executable.value;
    const bytes = raw instanceof Uint8Array ? raw : (raw as { value?: Uint8Array })?.value;
    if (!bytes) return null;
    return Buffer.from(bytes).toString('hex');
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
      eventList: simulation.events,
      latestLedger: simulation.latestLedger ?? null,
      authEntries: result?.auth?.length ?? 0,
      transactionData: simulation.transactionData ?? null,
      ...(result?.auth ? { authList: [...result.auth] } : {}),
      costCpuInsns: simulation.cost?.cpuInsns ?? null,
      costMemBytes: simulation.cost?.memBytes ?? null,
    };
  }

  private decodeReturn(valueXdr?: string): { native: unknown; xdr: string | null } {
    if (!valueXdr) return { native: null, xdr: null };
    const scval = xdr.ScVal.fromXdr(valueXdr, 'base64');
    return { native: scValToNative(scval), xdr: valueXdr };
  }
}
