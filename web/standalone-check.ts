import { QUICKSTART_DIGEST } from '../src/backends/standalone/pin';
import { actions, alertBox, box, btn, details, field, input, select, send, warn } from './lab-controls';
import { playgroundState } from './playground';
import { create, openPanel, panel } from './ui';

export function standaloneCheck() {
  openPanel('Standalone check', 'Run one call on a new local Stellar ledger. Docker removes the ledger after the check.');
  const artifacts = playgroundState().artifacts.filter(a =>
    a.storedBytesVerified && a.deployment.ready && !a.constructor.inputs.length && a.functions.length);
  panel.append(box('lab', details('Linux x64 setup', create('p',
    'Pull the verified Quickstart image once with Docker. The worker uses no public network or published ports.'),
    create('code', 'docker pull stellar/quickstart@' + QUICKSTART_DIGEST))));
  if (!artifacts.length) {
    panel.append(create('p', 'Add a deployable WASM with no constructor arguments in Playground to begin.'));
    return;
  }
  const artifact = select(artifacts.map(a => [a.id, a.fileName]));
  const form = box('lab lab-stack');
  const functions = box('lab-stack');
  form.append(field('Contract', artifact), functions);
  panel.append(form);
  function chooseContract() {
    const selected = artifacts.find(a => a.id === artifact.value)!;
    const fn = select(selected.functions.map(f => [f.name, f.signature]));
    const content = box('lab-stack');
    functions.replaceChildren(field('Function', fn), content);
    function chooseFunction() {
      const method = selected.functions.find(f => f.name === fn.value)!;
      const fields = method.inputs.map(i => {
        const number = i.type.display === 'i32';
        const control = input('', number ? '0' : 'Base64 ScVal');
        return { control, number, row: field(i.name + ' · ' + i.type.display, control) };
      });
      const result = box('lab-stack');
      result.setAttribute('role', 'status');
      const error = alertBox();
      async function run(apply: boolean) {
        const values = fields.map(f => (f.number ? 'i32:' : 'xdr:') + f.control.value.trim());
        error.textContent = '';
        result.replaceChildren(create('p', 'Starting Quickstart, verifying signatures and deploying…'));
        const controls = form.querySelectorAll('button, select, input');
        controls.forEach(c => c.setAttribute('disabled',''));
        try {
          const {standalone} = await send('standaloneCheck', {
            artifactId:selected.id, standalone: {fn:method.name, values, apply},
          });
          if (!standalone) throw Error('No standalone receipt.');
          result.replaceChildren(
            create('strong', (apply ? 'Applied' : 'Simulated') + ' · ledger ' + standalone.ledger),
            create('p', 'Protocol ' + standalone.hostProtocol + ' · estimated resource fee ' +
              standalone.simulation.fee + ' stroops · private ledger removed'),
            create('code', 'Result XDR · ' + standalone.simulation.resultXdr),
            details('Receipts and code identity', create('pre', JSON.stringify(standalone,null,2))),
          );
        } catch (e) {
          result.replaceChildren();
          warn(error,e);
        } finally { controls.forEach(c => c.removeAttribute('disabled')); }
      }
      content.replaceChildren(...fields.map(f=>f.row),
        create('p', 'Uses a temporary local signer. Each check begins from a fresh deployment.'),
        actions(btn('Simulate',()=>run(false),'primary'), btn('Simulate and apply',()=>run(true))), error, result);
    }
    fn.onchange = chooseFunction;
    chooseFunction();
  }
  artifact.onchange = chooseContract;
  chooseContract();
}
