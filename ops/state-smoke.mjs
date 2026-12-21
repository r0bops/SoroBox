import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PlaygroundService } from '../dist/core/playground-service.js';
import { Lab } from '../dist/core/lab.js';

const dir = await mkdtemp(join(tmpdir(), 'sorobox-state-test-'));
const req = () => randomUUID();
const sessionId = () => ({});
let service, lab;
async function open() {
  service = new PlaygroundService({ dataDir: dir });
  lab = new Lab(service.store, undefined, false);
}
await open();
try {
  const bytes = await readFile('artifacts/checkpoint1/sorobox_statebox.wasm');
  const { artifact } = await service.saveArtifact(bytes, 'statebox.wasm');
  const env = (await lab.command({ action: 'environment', requestId: req(), environment: { name: 'State test', actors: [{ name: 'Alice', xlm: '100' }] } })).environment;
  console.log('env', env.id, 'artifact fns', artifact.functions.map(f => [f.name, f.inputs.map(i=>i.type.display), f.outputs.map(o=>o.type.display)]));
  let res = await lab.command({ action: 'start', requestId: req(), environmentId: env.id, artifactId: artifact.id, deployer: 'Alice', constructorArgs: [], deployments: [{ alias: 'Box', artifactId: artifact.id, file: 'statebox.wasm', deployer: 'Alice', constructorArgs: [] }] });
  let run = res.run;
  const ref = () => ({ id: run.id, revision: run.revision, deployment: run.deployments?.[0]?.id });
  res = await lab.command({ action: 'deploy', requestId: req(), ...ref() });
  run = res.run;
  console.log('deployed', run.state, run.deployments?.[0]?.contract, run.error);
  async function setValue(value) {
    const step = { actor: 'Alice', fn: 'set', deployment: 'Box', args: [{ type: 'u64', value: String(value) }] };
    let r = await lab.command({ action: 'simulate', requestId: req(), ...ref(), step });
    if (!r.preview) { console.log('sim err', r.run.entries.at(-1)); throw Error('no preview'); }
    r = await lab.command({ action: 'apply', requestId: req(), ...ref(), token: r.preview, deployment: run.deployments[0].id });
    run = r.run;
    if (run.error) throw Error(run.error);
  }
  async function getValue() {
    const step = { actor: 'Alice', fn: 'get', deployment: 'Box', args: [] };
    const r = await lab.command({ action: 'read', requestId: req(), ...ref(), step });
    run = r.run;
    return run.entries.at(-1).result?.value;
  }
  await setValue(80);
  console.log('after set 80 ->', await getValue(), 'clock', run.clock);
  let saved = await lab.command({ action: 'saveCheckpoint', requestId: req(), ...ref(), name: 'at-80' });
  const cp = saved.checkpoint;
  run = saved.run;
  console.log('checkpoint', cp.id, cp.sequence, cp.timestamp, cp.sizeBytes, cp.mode);
  await setValue(95);
  console.log('branch topology ->', await getValue());
  // branched run at 80
  let br = await lab.command({ action: 'branchCheckpoint', requestId: req(), checkpointId: cp.id, name: 'branch-80' });
  const branchRun = br.run;
  console.log('branched state', branchRun.state, branchRun.entries.at(-1)?.result?.value, branchRun.branch);
  // stop original and close, reopen backend to prove persistence
  await lab.command({ action: 'stop', requestId: req(), id: run.id, revision: run.revision });
  await lab.close(); service.close();
  await open();
  // restored from durable checkpoint after restart
  const br2 = await lab.command({ action: 'branchCheckpoint', requestId: req(), checkpointId: cp.id, name: 'restored-after-restart' });
  const restored = br2.run;
  console.log('restored after restart', restored.state, restored.entries.at(-1)?.result?.value, restored.clock, restored.origin);
  // interact with restored session to read and modify to 60
  run = restored;
  console.log('restored read ->', await getValue());
  await setValue(60);
  console.log('restored changed ->', await getValue());
  // delete referenced checkpoint should fail
  try { await lab.command({ action: 'deleteCheckpoint', requestId: req(), checkpointId: cp.id }); console.log('ERROR deleted referenced'); } catch (e) { console.log('delete referenced blocked:', e.code || e.message); }
  // override preview/apply native xlm
  let ov = await lab.command({ action: 'previewOverride', requestId: req(), ...ref(), override: { kind: 'native-xlm', actor: 'Alice', amountStroops: '123456789' } });
  console.log('override preview', ov.overridePreview?.detail);
  const applied = await lab.command({ action: 'applyOverride', requestId: req(), ...ref(), token: ov.overridePreview.token });
  run = applied.run;
  console.log('override applied', applied.override.kind, applied.override.oldValue, '->', applied.override.proposedValue, 'restore', applied.restorePoint.id);
  // storage preview/apply/delete
  const { xdr } = await import('@stellar/stellar-sdk');
  const keyXdr = xdr.ScVal.scvSymbol('probe').toXdr('base64');
  const valXdr = xdr.ScVal.scvU64(7n).toXdr('base64');
  ov = await lab.command({ action: 'previewOverride', requestId: req(), ...ref(), override: { kind: 'contract-storage', contract: run.deployments[0].contract, keyXdr, valueXdr: valXdr, durability: 'persistent' } });
  const st = await lab.command({ action: 'applyOverride', requestId: req(), ...ref(), token: ov.overridePreview.token });
  run = st.run;
  console.log('storage override', st.override.oldValue.slice(0,30), '->', st.override.proposedValue);
  ov = await lab.command({ action: 'previewOverride', requestId: req(), ...ref(), override: { kind: 'contract-storage', contract: run.deployments[0].contract, keyXdr, valueXdr: null, durability: 'persistent' } });
  console.log('storage old before delete:', ov.overridePreview.oldValue.slice(0, 30));
  const del = await lab.command({ action: 'applyOverride', requestId: req(), ...ref(), token: ov.overridePreview.token });
  run = del.run;
  console.log('storage deleted ->', del.override.proposedValue, 'new preview oldValue', (await lab.command({ action: 'previewOverride', requestId: req(), ...ref(), override: { kind: 'contract-storage', contract: run.deployments[0].contract, keyXdr, valueXdr: valXdr, durability: 'persistent' } })).overridePreview.oldValue);
  // advance guarded target
  const before = run.clock;
  const adv = await lab.command({ action: 'advance', requestId: req(), ...ref(), targetSequence: before.sequence + 5, targetTimestamp: String(BigInt(before.timestamp) + 25n) });
  run = adv.run;
  console.log('target advance', before, '->', run.clock, 'entry clock', run.entries.at(-1).clock?.requested);
} catch (e) {
  console.error('FAILED', e.code, e.message, e.stack?.split('\n').slice(0,4).join('\n'));
  process.exitCode = 1;
} finally {
  try { await lab?.close(); } catch {}
  try { service?.close(); } catch {}
  await rm(dir, { recursive: true, force: true });
}
