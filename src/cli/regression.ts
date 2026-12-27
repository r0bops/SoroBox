import { open, writeFile } from 'node:fs/promises';
import { PLAYGROUND_MAX_BYTES } from '../core/playground-types.js';
import { reproduceFailedTx } from '../core/regression.js';
import { txHash } from '../core/tx-import.js';

export async function readWasm(path: string) {
  const source = await open(path, 'r');
  try {
    const info = await source.stat();
    if (!info.isFile() || info.size > PLAYGROUND_MAX_BYTES)
      throw Error('Expected a WASM file up to 1 MiB.');
    const bytes = await source.readFile();
    if (
      !bytes.subarray(0, 8).equals(Buffer.from('0061736d01000000', 'hex')) ||
      bytes.length > PLAYGROUND_MAX_BYTES
    )
      throw Error('Invalid WASM module.');
    return bytes;
  } finally {
    await source.close();
  }
}

export async function prove(args: string[]) {
  const [id, ...flags] = args;
  if (
    flags.length !== 4 ||
    !['--wasm', '--out'].every((key) => flags[0] === key || flags[2] === key) ||
    !flags[1] ||
    !flags[3] ||
    flags[1].startsWith('--') ||
    flags[3].startsWith('--')
  )
    throw Error('Usage: sorobox prove <failed-testnet-hash> --wasm <fixed.wasm> --out <regression.json>');
  const out = flags[0] === '--out' ? flags[1] : flags[3];
  const path = flags[0] === '--wasm' ? flags[1] : flags[3];
  const bundle = await reproduceFailedTx(txHash(id), await readWasm(path));
  await writeFile(out, JSON.stringify(bundle), { flag: 'wx', mode: 0o600 });
  return {
    state: 'passed',
    tx: bundle.tx.hash,
    ledger: bundle.result.original.ledger,
    capture: bundle.origin.kind === 'testnet' && bundle.origin.history ? 'previous-ledger' : 'reproduction',
    result: bundle.result,
    digest: bundle.digest,
    out,
  };
}
