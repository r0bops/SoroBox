import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  Account, Address, Asset, Contract, Keypair, Networks, Operation, StrKey,
  TransactionBuilder, rpc, xdr,
} from '@stellar/stellar-sdk';

import { QUICKSTART_DIGEST } from './pin.js';
export { QUICKSTART_DIGEST } from './pin.js';
const network = Networks.STANDALONE;
function docker(args: string[], input = '', timeout = 15000): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = execFile('docker', args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
      if (err) reject(Error('Quickstart Docker ' + args[0] + ' failed (' + err.code + '). Check the pinned image and Docker runtime.'));
      else resolve(out.trim());
    });
    proc.stdin?.on('error', () => {}).end(input);
  });
}

type Simulation = rpc.Api.RawSimulateTransactionResponse;
type Submitted = {status: string; hash: string; errorResultXdr?: string};

// This class is only used by the qualification probe and the gated backend.
// RPC is reached via docker exec. No host ports, host mounts or public RPCs.
export class QuickstartRuntime {
  private container = '';
  private source = Keypair.random();
  private accounts = new Set<string>();
  constructor(private digest: string, private protocol: number) {}

  private async request<T>(path: string, payload?: object): Promise<T> {
    if (!this.container) throw Error('Start the standalone worker first.');
    const json = await docker(['exec', '-i', this.container, 'curl', '-fsS', '--max-time', '12',
      ...(payload ? ['-H', 'Content-Type: application/json', '--data-binary', '@-'] : []),
      'http://127.0.0.1:8000/' + path], JSON.stringify(payload));
    return JSON.parse(json);
  }

  private async call<T>(method: string, params?: object): Promise<T> {
    const response = await this.request<{result?: T; error?: {message: string}}>('rpc',
      {jsonrpc:'2.0', id:1, method, params});
    if (response.error || !response.result) throw Error(method + ' failed · ' + (response.error?.message ?? 'no result'));
    return response.result;
  }

  async start() {
    if (this.container || this.digest !== QUICKSTART_DIGEST || this.protocol !== 30)
      throw Error('Use an idle worker with the tested Protocol 30 Quickstart image.');
    const name = 'sorobox-quickstart-' + randomUUID();
    const id = await docker(['create', '--pull=never', '--name', name, '--rm', '--network', 'none',
      '--label','sorobox.managed=true','--label','sorobox.backend=quickstart',
      '--memory=3g','--cpus=2','--entrypoint=/usr/bin/timeout', 'stellar/quickstart@' + this.digest,
      '--kill-after=15s','30m','/start','--local','--enable','core,rpc']);
    if (!/^[a-f0-9]{64}$/.test(id)) throw Error('Invalid Quickstart container identity.');
    this.container = id;
    try {
      await docker(['start',id]);
      const isolated = await docker(['inspect','--format','{{.HostConfig.NetworkMode}} {{len .HostConfig.PortBindings}}',id]);
      if (isolated !== 'none 0') throw Error('Standalone network is not isolated.');
      const deadline = Date.now()+90000;
      let ready = false;
      while (Date.now() < deadline) {
        const health = await this.call<{status:string}>('getHealth').catch(() => undefined);
        if (health?.status === 'healthy') {
          // The local funding service starts only after configuration upgrades.
          const bot = await docker(['exec',id,'supervisorctl','status','friendbot']).catch(() => '');
          if (/^friendbot\s+RUNNING/.test(bot)) { ready = true; break; }
        }
        await sleep(1000);
      }
      if (!ready) throw Error('Standalone RPC readiness timed out.');
      const info = await this.call<{passphrase:string;protocolVersion:number}>('getNetwork');
      if (info.passphrase !== network || info.protocolVersion !== this.protocol)
        throw Error('Standalone network or protocol mismatch.');
      this.source = Keypair.random();
      const account = this.source.publicKey();
      const funded = await this.request<{successful:boolean}>('friendbot?addr='+account);
      if (!funded.successful) throw Error('Local Friendbot could not fund the test source.');
      for (let i=0; i<20 && !(await this.account(account)); i++) await sleep(500);
      if (!await this.account(account)) throw Error('Local funding did not reach the ledger.');
      this.accounts.add(account);
      return {containerId:id, imageDigest:this.digest, hostProtocol:info.protocolVersion};
    } catch (error) {
      await this.dispose();
      throw error;
    }
  }

  private async account(address: string) {
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({
      accountId: Keypair.fromPublicKey(address).xdrAccountId(),
    })).toXdr('base64');
    const result = await this.call<{entries?:{xdr:string}[]}>('getLedgerEntries',{keys:[key]});
    if (!result.entries?.length) return;
    const data = xdr.LedgerEntryData.fromXdr(result.entries[0]!.xdr,'base64');
    if (data.type !== 'account') throw Error('Unexpected standalone ledger entry.');
    return data.account;
  }

  private async transaction(op: xdr.Operation) {
    const address = this.source.publicKey();
    const source = await this.account(address);
    if (!source) throw Error('Standalone source missing.');
    return new TransactionBuilder(new Account(address,source.seqNum.toString()), {
      fee:'10000', networkPassphrase:network,
    }).addOperation(op).setTimeout(60).build();
  }

  private async prepare(op: xdr.Operation) {
    const tx = await this.transaction(op);
    const raw = await this.call<Simulation>('simulateTransaction',{transaction:tx.toXDR()});
    const sim = rpc.parseRawSimulation(raw);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result)
      throw Error('Standalone simulation rejected · '+('error' in sim ? sim.error : 'no result'));
    return { tx: rpc.assembleTransaction(tx,sim).build(), result:sim.result.retval, fee:sim.minResourceFee };
  }

  private async submit(tx: Awaited<ReturnType<QuickstartRuntime['transaction']>>) {
    tx.sign(this.source);
    const hash = Buffer.from(tx.hash()).toString('hex');
    const submitted = await this.call<Submitted>('sendTransaction',{transaction:tx.toXDR()});
    if (submitted.hash !== hash || !['PENDING','DUPLICATE'].includes(submitted.status))
      throw Error('Standalone rejected transaction ' + hash + ' · ' + submitted.status);
    const deadline = Date.now()+45000;
    while (Date.now() < deadline) {
      const record = await this.call<{status:string}>('getTransaction',{hash});
      if (record.status === 'SUCCESS') return { receipt:hash, status:record.status };
      if (record.status !== 'NOT_FOUND') throw Error('Standalone transaction ' + hash + ' · ' + record.status);
      await sleep(600);
    }
    throw Error('Standalone finality unknown · ' + hash + '. Inspect the receipt before retrying.');
  }

  private funding(address:string, amount:string, existing:boolean) {
    return existing ? Operation.payment({destination:address,asset:Asset.native(),amount})
      : Operation.createAccount({destination:address,startingBalance:amount});
  }

  async checkAdmission() {
    const op = this.funding(Keypair.random().publicKey(),'2',false);
    const tx = await this.transaction(op);
    const reply = await this.call<Submitted>('sendTransaction',{transaction:tx.toXDR()});
    if (reply.status !== 'ERROR' || !reply.errorResultXdr ||
      xdr.TransactionResult.fromXdr(reply.errorResultXdr,'base64').result.type !== 'txBadAuth')
      throw Error('Expected rejection of an unsigned transaction.');
  }

  async fund(address:string, stroops:string) {
    if (!StrKey.isValidEd25519PublicKey(address) || !/^[1-9][0-9]{0,18}$/.test(stroops) ||
        BigInt(stroops) > 9223372036854775807n) throw Error('Invalid standalone funding request.');
    const padded = stroops.padStart(8,'0');
    const amount = padded.slice(0,-7)+'.'+padded.slice(-7);
    const op = this.funding(address,amount,!!await this.account(address));
    await this.submit(await this.transaction(op));
    this.accounts.add(address);
  }

  async deploy(wasm:Buffer,salt:Buffer) {
    if (salt.length !== 32 || !wasm.length || wasm.length > 2*1024*1024) throw Error('Invalid deployment inputs.');
    const upload = await this.prepare(Operation.uploadContractWasm({wasm}));
    await this.submit(upload.tx);
    const created = await this.prepare(Operation.createCustomContract({
      address:new Address(this.source.publicKey()), wasmHash:createHash('sha256').update(wasm).digest(), salt,
    }));
    const contractId = Address.fromScVal(created.result).toString();
    const {receipt} = await this.submit(created.tx);
    return {contractId,receipt};
  }

  private invocation(contractId:string, fn:string, argsXdr:string[]) {
    return new Contract(contractId).call(fn,...argsXdr.map(arg=>xdr.ScVal.fromXdr(arg,'base64')));
  }
  async simulate(contractId:string, fn:string, argsXdr:string[]) {
    const {result,fee} = await this.prepare(this.invocation(contractId,fn,argsXdr));
    return {resultXdr:result.toXdr('base64'),fee};
  }
  async apply(contractId:string, fn:string, argsXdr:string[]) {
    return this.submit((await this.prepare(this.invocation(contractId,fn,argsXdr))).tx);
  }
  async inspect() {
    if (!this.container) return {running:false,accounts:0,ledger:0};
    const {sequence} = await this.call<{sequence:number}>('getLatestLedger');
    return {running:true,accounts:this.accounts.size,ledger:sequence};
  }
  async dispose() {
    if (!this.container) return {removed:false};
    const id = this.container;
    await docker(['rm','-fv',id]);
    if (await docker(['ps','-aq','--filter','id='+id])) throw Error('Quickstart cleanup incomplete.');
    this.accounts.clear();
    this.container = '';
    return {removed:true};
  }
}
