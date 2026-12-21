import type { Setup } from '../src/core/lab-types';
import { create } from './ui';
import { playgroundState, refreshPlayground } from './playground';
import { alertBox, box, btn, field, select, send, warn } from './lab-controls';
import { PRESETS, resolvePreset, type PresetDefinition } from './presets';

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
