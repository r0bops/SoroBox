import { createHash, randomBytes } from 'node:crypto';
import { xdr } from '@stellar/stellar-sdk';
import { QUICKSTART_DIGEST, QuickstartRuntime } from './runtime.js';

export async function checkStandalone(wasm: Buffer, fn: string, values: string[], apply: boolean) {
  if (!/^[a-zA-Z0-9_]{1,32}$/.test(fn) || values.length > 32 || wasm.length > 2*1024*1024)
    throw Error('Invalid standalone call.');
  if (!wasm.subarray(0, 8).equals(Buffer.from('0061736d01000000','hex'))) throw Error('Choose a WASM module.');
  const inputs = values.map(value => {
    if (/^i32:-?\d{1,10}$/.test(value)) {
      const n = Number(value.slice(4));
      if (n >= -2147483648 && n <= 2147483647) return xdr.ScVal.scvI32(n).toXdr('base64');
    }
    if (value.startsWith('xdr:') && value.length < 65536) {
      const encoded = xdr.ScVal.fromXdr(value.slice(4),'base64').toXdr('base64');
      if ('xdr:' + encoded === value) return encoded;
    }
    throw Error('Expected i32:N or xdr:BASE64 argument.');
  });
  const worker = new QuickstartRuntime(QUICKSTART_DIGEST,30);
  try {
    const { imageDigest,hostProtocol } = await worker.start();
    await worker.checkAdmission();
    const deployed = await worker.deploy(wasm,randomBytes(32));
    const simulation = await worker.simulate(deployed.contractId,fn,inputs);
    const submission = apply ? await worker.apply(deployed.contractId,fn,inputs) : undefined;
    return {
      network: 'standalone', backend:'Quickstart', imageDigest, hostProtocol,
      sha256:createHash('sha256').update(wasm).digest('hex'), deployed, fn, simulation, submission,
      ledger:(await worker.inspect()).ledger,
    };
  } finally {
    await worker.dispose();
  }
}
