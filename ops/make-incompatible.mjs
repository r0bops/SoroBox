// Create a negative compatibility artifact from our own fixture by changing the
// protocol declared in the Soroban `contractenvmetav0` custom section. The
// module body is unchanged; this only exercises the metadata preflight and the
// host's declared-protocol check. It is not a separately built contract.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const [input, output, target = '28'] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node ops/make-incompatible.mjs <in.wasm> <out.wasm> [protocol]');
  process.exit(2);
}

const wasm = Buffer.from(readFileSync(input));
const name = Buffer.from('contractenvmetav0');
const nameAt = wasm.indexOf(name);
if (nameAt < 0) throw new Error('contractenvmetav0 custom section not found');
const dataAt = nameAt + name.length;
// SCEnvMetaEntry: kind (u32) then protocol (u32) then pre_release (u32).
const kind = wasm.readUInt32BE(dataAt);
const current = wasm.readUInt32BE(dataAt + 4);
const wanted = Number(target);
if (kind !== 0) throw new Error(`unexpected SCEnvMetaEntry kind ${kind}`);
if (!Number.isInteger(wanted) || wanted <= current || wanted > 0xffff) {
  throw new Error(`refusing protocol target ${target} for current ${current}`);
}
wasm.writeUInt32BE(wanted, dataAt + 4);
writeFileSync(output, wasm);

const meta = JSON.parse(
  execFileSync('stellar', ['contract', 'info', 'env-meta', '--wasm', output, '--output', 'json'], {
    encoding: 'utf8',
  }),
);
const got = meta?.[0]?.sc_env_meta_kind_interface_version?.protocol;
if (got !== wanted) throw new Error(`env-meta verification failed: expected ${wanted}, got ${got}`);
console.log(`incompatible artifact: protocol ${current} -> ${wanted} (${output})`);
