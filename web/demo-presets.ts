import type { Setup } from '../src/core/lab-types';
import { isDemoWorkspace } from './routes';
import { create } from './ui';
import { playgroundState, refreshPlayground } from './playground';
import { alertBox, box, btn, field, select, send, warn } from './lab-controls';
import { collectionSteps, PRESETS, resolvePreset, type PresetDefinition } from './presets';
import { stepSummary } from './lab-editor';
import { tokenDisplay, tokenUnits } from '../src/core/token-units';

// Use the private runner's scenario definitions for the browser preview.
// Only the expected values are computed here. No worker receipts are generated.
export function previewPresets() {
  const url = new URL(location.href);
  const requested = isDemoWorkspace() ? url.searchParams.get('preset') : history.state?.previewPreset;
  const initial = PRESETS.find((item) => item.id === requested)?.id ?? 'trustless-work-escrow';
  const picker = select(PRESETS.map((p) => [p.id, p.name]), initial);
  const preview = box('lab-stack');
  const card = box(
    'lab-card',
    create('strong', 'BROWSER PREVIEW'),
    create('h2', 'Explore a preset'),
    create('p', 'Inspect the planned calls and expected results. A local worker runs the contracts.'),
    field('Preset', picker),
    preview,
  );
  function draw() {
    const preset = PRESETS.find((item) => item.id === picker.value)!;
    const escrow = preset.id === 'trustless-work-escrow';
    const oracle = preset.id === 'reflector-oracle';
    const steps = create('ol');
    steps.className = 'preset-steps';
    const results = box('preset-results');
    results.setAttribute('aria-live', 'polite');
    const amount = create('input');
    amount.type = 'number';
    amount.min = escrow ? '0.0000001' : '0';
    amount.step = escrow ? '0.0000001' : '1';
    if (oracle) amount.max = '99';
    amount.value = escrow ? '1000' : '30';
    function update() {
      steps.replaceChildren();
      results.replaceChildren();
      if ((escrow || oracle) && (!amount.value || !amount.validity.valid)) {
        results.textContent = escrow
          ? 'Enter a positive amount with up to seven decimal places.'
          : 'Enter a whole percentage from 0 to 99.';
        return;
      }
      let plan = preset.steps;
      try {
        if (escrow) {
          plan = collectionSteps(preset.id, {
            escrowAmount: tokenUnits(amount.value, 7),
            platformFeeBps: '250',
          });
        } else if (oracle) {
          plan = collectionSteps(preset.id, {
            thresholdBps: '9000',
            shockBps: String(10000 - amount.valueAsNumber * 100),
            maxAgeSeconds: '900',
          });
        }
      } catch (error) {
        results.textContent = (error as Error).message;
        return;
      }
      const labels: Record<string, string> = escrow
        ? { payout: 'Freelancer', fee: 'Platform', settled: 'Escrow' }
        : { below_limit: '90% threshold', lower_limit: '65% threshold', stale: 'Stale quote' };
      for (const step of plan) {
        const row = create('li');
        row.append(create('code', stepSummary(step)));
        steps.append(row);
        if (!(escrow || oracle) || !labels[step.id] || !step.expected || !('value' in step.expected)) continue;
        const value = step.expected.value;
        const result = escrow ? tokenDisplay(String(value), 7) + ' USDC' : value ? 'Eligible' : 'Ineligible';
        results.append(box('', create('small', labels[step.id]), create('b', result)));
      }
    }
    const controls = box('lab-stack');
    if (escrow || oracle) {
      amount.oninput = update;
      controls.append(
        field(escrow ? 'Escrow amount (test USDC)' : 'BTC price drop (%)', amount),
        create('b', escrow ? 'Expected balances after release · 2.5% fee' : 'Expected consumer responses'),
        results,
      );
    }
    const calls = create('details');
    calls.open = !(escrow || oracle);
    calls.append(create('summary', 'Review ' + preset.steps.length + ' planned calls'), steps);
    preview.replaceChildren(
      create('p', oracle ? 'Use the captured BTC/USD quote to test price and age limits.' : preset.description),
      controls,
      calls,
    );
    update();
  }
  picker.onchange = () => {
    if (isDemoWorkspace()) {
      url.searchParams.set('preset', picker.value);
      history.replaceState(history.state, '', url);
    } else history.replaceState({ ...history.state, previewPreset: picker.value }, '');
    draw();
  };
  draw();
  return card;
}

export function demoPresets(upload: () => void, edit: (setup: Setup, preset: PresetDefinition) => void) {
  const presetSelect = select(
    [['', 'Choose a preset…'] as [string, string], ...PRESETS.map((p) => [p.id, p.name] as [string, string])],
    new URLSearchParams(location.search).get('preset') ?? '',
  );
  const presetError = alertBox();
  const presetInfo = create('p', '');
  function describe() {
    presetError.textContent = '';
    loadPreset.disabled = !presetSelect.value;
    const preset = PRESETS.find((item) => item.id === presetSelect.value);
    presetInfo.textContent = preset
      ? preset.description + ' Requires ' + preset.requirements.map((r) => r.label).join(', ') + '.'
      : '';
  }
  const loadPreset = btn('Load preset', async () => {
    presetError.textContent = '';
    loadPreset.disabled = presetSelect.disabled = true;
    try {
      await loadExample(presetSelect.value, edit);
    } catch (err) {
      warn(presetError, err);
    } finally {
      loadPreset.disabled = presetSelect.disabled = false;
    }
  });
  presetSelect.onchange = () => {
    describe();
    const url = new URL(location.href);
    if (presetSelect.value) url.searchParams.set('preset', presetSelect.value);
    else url.searchParams.delete('preset');
    history.replaceState(null, '', url);
  };
  describe();
  return box(
    'lab-card',
    create('strong', 'DEMO PRESETS'),
    create(
      'p',
      'Load a preset to register its verified local WASM files and prepare an editable scenario. No worker starts until replay.',
    ),
    box('lab-inline', field('Preset', presetSelect), loadPreset, btn('Upload WASM', upload)),
    presetInfo,
    presetError,
  );
}

export async function loadExample(id: string, edit?: (setup: Setup, preset: PresetDefinition) => void) {
  const plan = resolvePreset(id, playgroundState().artifacts);
  if (!plan) throw Error('Select a preset.');
  if (plan.missing.length) {
    await send('loadExamples', { digests: plan.missing.map((item) => item.digest) });
    await refreshPlayground();
  }
  const resolved = resolvePreset(id, playgroundState().artifacts);
  if (!resolved || resolved.missing.length)
    throw Error('Could not verify the required contracts. Refresh and retry.');
  const { environment: saved } = await send('environment', {
    environment: { name: resolved.definition.name, actors: resolved.definition.actors },
  });
  const setupObj: Setup = {
    environment: saved!,
    artifactId: resolved.deployments[0]!.artifactId,
    file: resolved.deployments[0]!.file,
    deployer: resolved.deployments[0]!.deployer,
    constructorArgs: resolved.deployments[0]!.constructorArgs,
    deployments: resolved.deployments,
    installations: resolved.definition.installations,
  };
  edit?.(setupObj, resolved.definition);
  return setupObj;
}
