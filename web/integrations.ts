import { connectCollection } from './environment-recipe';
import { create, openPanel, notify, panel } from './ui';
import { alertBox, box, btn, data, details, field, input, select, send, syncLab, warn } from './lab-controls';
import { projectFetch } from './storage';
import { navigateWorkspace } from './routes';
import type { CollectionDefinition, InstalledCollection } from '../src/core/collection-types';
import type { Quote } from './presets';

import { glyph } from './workbench';
import { playgroundState, refreshPlayground } from './playground';
import './integrations.css';

async function openCollection(installed: InstalledCollection, preset: string, selectedQuote: string) {
  const { collectionId, collectionVersion, definition } = installed;
  const { collectionSteps, PRESETS } = await import('./presets');
  const template = PRESETS.find((item) => item.id === preset);
  if (
    !template ||
    !template.requirements.every((req) => definition.artifacts.some((a) => a.sha256 === req.digest))
  )
    throw Error('The installed artifacts differ from the verified preset. Review the collection update.');
  const variables = Object.fromEntries(definition.variables.map((item) => [item.id, item.default]));
  const quote =
    preset === 'reflector-oracle'
      ? ((selectedQuote
          ? await send('getObservation', { id: selectedQuote })
          : await send('useSavedReflectorCapture', {})
        ).observation as Quote)
      : undefined;
  const steps = collectionSteps(preset, variables, quote);
  const { loadExample } = await import('./demo-presets');
  const setup = await loadExample(preset);
  const { scenario } = await send('scenario', {
    environmentId: setup.environment.id,
    reviewedEnvironment: setup.environment,
    deployments: setup.deployments,
    installations: setup.installations,
    artifactId: setup.artifactId,
    deployer: setup.deployer,
    constructorArgs: setup.constructorArgs,
    scenario: {
      name: template.name,
      steps,
      metadata: { collectionId, collectionVersion, variables, quote },
    },
  });
  panel.close();
  navigateWorkspace('playground', 'edit/' + scenario!.id);
}

function downloadJson(name: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name.endsWith('.json') ? name : name + '.sorobox.json';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function fixtureRequest(body: object) {
  if (!data.csrf) await syncLab();
  const response = await projectFetch('/api/playground/fixtures', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SoroBox-Session': data.csrf! },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error?.message ?? 'Fixture request failed.');
  await syncLab();
  return result;
}

function editCollection(collection: InstalledCollection, refresh: () => void) {
  openPanel(
    'Edit installed collection copy',
    'Changes stay local to this project. A repeated install will ask before replacing edits.',
  );
  const definition = structuredClone(collection.definition);
  const description = input(definition.description);
  const defaults = new Map<string, HTMLInputElement>();
  const form = create('form');
  form.className = 'lab lab-dialog';
  form.append(field('Description', description));
  for (const variable of definition.variables) {
    const control = input(variable.default ?? '');
    defaults.set(variable.id, control);
    form.append(field(variable.label + ' default (' + variable.type + ')', control, variable.description));
  }
  const save = btn('Save collection copy', async () => {
    save.disabled = true;
    try {
      const updated = {
        ...definition,
        description: description.value.trim() || definition.description,
        variables: definition.variables.map((v) => ({
          ...v,
          default: defaults.get(v.id)?.value ?? v.default,
        })),
      };
      await send('editCollection', { collectionId: collection.collectionId, collection: updated });
      panel.close();
      notify('Saved collection copy.');
      refresh();
    } catch (error) {
      warn(message, error);
    } finally {
      save.disabled = false;
    }
  });
  const message = alertBox();
  form.append(message, box('actions', save));
  form.onsubmit = (e) => e.preventDefault();
  panel.append(form);
}

function chooseReplacement(collectionId: string, diff: unknown, refresh: () => void) {
  openPanel(
    'Replace edited collection?',
    'The installed copy differs from the bundled version. Choose explicitly.',
  );
  const message = alertBox();
  panel.append(
    box('lab', details('Changes to this copy', create('pre', JSON.stringify(diff, null, 2)))),
    message,
  );
  const replace = btn('Replace with bundled version', async () => {
    replace.disabled = true;
    try {
      await send('installBundledCollection', { collectionId, replace: true });
      panel.close();
      notify('Replaced installed collection.');
      refresh();
    } catch (error) {
      warn(message, error);
    } finally {
      replace.disabled = false;
    }
  });
  const keep = btn('Keep my edited copy', () => panel.close());
  panel.append(box('actions', keep, replace));
}

async function replayOfflineFixture(fixture: unknown, rebind = false, all = true) {
  const parsed = fixture as { name?: string; setup?: { environment?: { signed?: boolean } } };
  if (parsed.setup?.environment?.signed && !rebind) {
    openPanel(
      'Rebind signed fixture?',
      'Signed fixtures do not contain test signing keys. Replaying creates a separately identified run with fresh backend-managed test identities; it is not identical for signature verification.',
    );
    const approve = btn('Replay with fresh test signers', async () => {
      approve.disabled = true;
      cancel.disabled = true;
      try {
        await replayOfflineFixture(fixture, true, all);
      } catch (error) {
        openPanel('Signed replay failed');
        const message = alertBox();
        panel.append(message);
        warn(message, error);
      }
    });
    const cancel = btn('Cancel', () => panel.close());
    panel.append(box('actions', cancel, approve));
    return;
  }
  const result = await fixtureRequest({
    action: 'replayFixture',
    requestId: crypto.randomUUID(),
    fixture,
    all,
    rebind,
  });
  if (result.run) {
    panel.close();
    notify(all ? 'Offline fixture replay finished.' : 'Offline worker ready. Step through the captured scenario.');
    navigateWorkspace('playground', 'run/' + result.run.id);
  }
}

function importFixtureFile(refresh: () => void) {
  const inputFile = document.createElement('input');
  inputFile.type = 'file';
  inputFile.accept = '.json,application/json';
  inputFile.hidden = true;
  document.body.append(inputFile);
  inputFile.oncancel = () => inputFile.remove();
  inputFile.onchange = async () => {
    const file = inputFile.files?.[0];
    inputFile.remove();
    if (!file) return;
    try {
      if (file.size > 32 * 1024 * 1024) throw Error('Fixture files are limited to 32 MiB.');
      const parsed = JSON.parse(await file.text());
      const imported = await fixtureRequest({ action: 'importFixture', fixture: parsed });
      const { inspection, fixture } = imported;
      const coverage = inspection.dependencies.completeness;
      openPanel(
        'Imported offline fixture',
        'Replay starts a private worker using only the reads saved in this file.',
      );
      const summary = create('dl');
      for (const [label, value] of [
        ['Scenario', inspection.scenario.name],
        ['Steps', inspection.scenario.steps],
        ['WASM files', inspection.artifacts.length],
        ['Captured keys', coverage.capturedKeys],
        ['Dependencies', coverage.complete ? 'Complete' : 'Incomplete'],
      ])
        summary.append(create('dt', label), create('dd', String(value)));
      const errorBox = alertBox();
      const replay = task('Replay offline', errorBox, () => replayOfflineFixture(fixture), 'primary');
      const download = btn('Download copy', () => downloadJson(fixture.id, fixture));
      const actions = create('footer');
      actions.append(download, replay);
      const summaryBox = box('lab collection-import', summary);
      if (!coverage.complete)
        summaryBox.append(
          create('p', 'Some dependencies are missing. Replay stops if the scenario needs any of them.'),
        );
      summaryBox.append(
        details('Dependency report', create('pre', JSON.stringify(inspection.dependencies, null, 2))),
        errorBox,
        actions,
      );
      panel.append(summaryBox);
      refresh();
    } catch (error) {
      openPanel('Fixture import failed');
      const message = alertBox();
      panel.append(message);
      warn(message, error);
    }
  };
  inputFile.click();
}

async function replayStoredFixture(fixtureId: string) {
  const result = await send('getFixture', { fixtureId });
  await replayOfflineFixture(result.fixture);
}

// The artwork represents the workflow, not a claim that upstream code is installed.
type Presentation = { category: string; summary: string; color: string; path: string };
const catalog = new Map<string, Presentation>(
  Object.entries({
    reflector: {
      category: 'Price oracle',
      color: '#a78bfa',
      summary: 'Test a BTC/USD price shock and a stale quote against a local SEP-40 oracle.',
      path: 'M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14M8 8a6 6 0 0 0 0 8M16 8a6 6 0 0 1 0 8M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    },
    'trustless-work': {
      category: 'Escrow',
      color: '#61acff',
      summary: 'Reject an early release, approve a milestone and check the final USDC payouts.',
      path: 'M12 2 3.5 5.5v5C3.5 16 7 20 12 22c5-2 8.5-6 8.5-11.5v-5ZM8.5 12l2.5 2.5 5-5',
    },
    blend: {
      category: 'Lending',
      color: '#55d9a1',
      summary: 'Supply collateral, borrow funds and trigger liquidation after a price drop.',
      path: 'M3 7l9-5 9 5-9 5ZM3 12l9 5 9-5M3 17l9 5 9-5',
    },
    soroswap: {
      category: 'Token swaps',
      color: '#ff9856',
      summary: 'Add liquidity, test slippage limits and swap tokens in a constant-product pool.',
      path: 'M3 9a6 6 0 0 1 6-5h11m-4-3 4 3-4 4M21 15a6 6 0 0 1-6 5H4m4 3-4-3 4-4',
    },
    aquarius: {
      category: 'Liquidity pools',
      color: '#43cce0',
      summary: 'Deposit into a pool, reject an invalid withdrawal and redeem your share.',
      path: 'M2 8q2.5-3 5 0t5 0 5 0 5 0M2 13q2.5-3 5 0t5 0 5 0 5 0M2 18q2.5-3 5 0t5 0 5 0 5 0',
    },
    defindex: {
      category: 'Vaults',
      color: '#ef87bb',
      summary: 'Allocate a vault strategy, record a loss and check rounding on redemption.',
      path: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 6v2m0 8v2M6 12h2m8 0h2',
    },
    openzeppelin: {
      category: 'Contract upgrades',
      color: '#849dff',
      summary: 'Block an unauthorized upgrade and verify that an admin upgrade preserves state.',
      path: 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5V14',
    },
    'stellar-asset-contracts': {
      category: 'Asset controls',
      color: '#eab954',
      summary: 'Set trustline limits, issue tokens and reject a transfer after access is revoked.',
      path: 'M19 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM14 2a10.5 10.5 0 0 1 0 20M11 8v8M8.5 9.5H12a1.3 1.3 0 1 1 0 2.5h-2a1.3 1.3 0 0 0 0 2.5h3.5',
    },
  }),
);

function mark(info?: Presentation) {
  const tile = box('collection-mark');
  if (!info) tile.append(glyph('blocks'));
  else {
    tile.style.setProperty('--mark', info.color);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', info.path);
    svg.append(path);
    tile.append(svg);
  }
  tile.setAttribute('aria-hidden', 'true');
  return tile;
}

function task(label: string, error: HTMLElement, run: () => Promise<void>, cls = '') {
  const button = btn(
    label,
    async () => {
      error.replaceChildren();
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      try {
        await run();
      } catch (reason) {
        warn(error, reason);
      } finally {
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
    },
    cls,
  );
  return button;
}

async function draftWallet(kind: '07d' | '07e') {
  const { walletScenario } = await import('../src/core/wallet-scenarios');
  const plan = walletScenario(kind);
  const digests = plan.digests.filter(digest => !playgroundState().artifacts.some(a => a.sha256 === digest));
  if (digests.length) {
    await send('loadExamples', { digests });
    await refreshPlayground();
  }
  const { environment } = await send('environment', { environment: plan.environment });
  const { scenario } = await send('scenario', {
    environmentId: environment!.id,
    reviewedEnvironment: environment,
    deployments: plan.deployments,
    scenario: plan.scenario,
  });
  panel.close();
  navigateWorkspace('playground', 'edit/' + scenario!.id);
}

function collectionDetails(
  def: CollectionDefinition,
  installed: InstalledCollection | undefined,
  refresh: () => void,
) {
  openPanel(def.name, def.description);
  const error = alertBox();
  const content = box('collection-details lab');
  const section = (label: string, ...nodes: HTMLElement[]) => content.append(create('h3', label), ...nodes);
  if (installed) {
    const collectionId = installed.collectionId;
    const manage = box(
      'collection-tools',
      btn('Edit copy', () => editCollection(installed, refresh)),
      task('Duplicate', error, async () => {
        await send('copyCollection', { collectionId });
        panel.close();
        refresh();
        notify('Created a copy in Installed.');
      }),
      task('Rollback', error, async () => {
        const { history } = await send('collectionHistory', { collectionId });
        if (!Array.isArray(history) || history.length < 2) {
          error.textContent = 'This copy has no earlier version.';
          return;
        }
        if (
          !confirm(
            'Roll back ' + def.name + ' to the previous version? Historical runs keep their own evidence.',
          )
        )
          return;
        await send('rollbackCollection', { collectionId });
        panel.close();
        refresh();
        notify('Restored the previous version.');
      }),
      task(
        'Remove',
        error,
        async () => {
          if (
            !confirm(
              'Uninstall ' +
                def.name +
                '? Saved scenarios and runs can block removal. Artifacts stay available for old runs.',
            )
          )
            return;
          await send('removeCollection', { collectionId });
          panel.close();
          refresh();
          notify('Collection removed.');
        },
        'remove',
      ),
    );
    if (data.collections?.bundled.some((item) => item.id === collectionId)) {
      manage.insertBefore(
        task('Check for update', error, async () => {
          const result = await send('installBundledCollection', { collectionId, replace: false });
          if (result.status === 'needs-choice') return chooseReplacement(collectionId, result.diff, refresh);
          panel.close();
          refresh();
          notify(result.status === 'unchanged' ? 'Already up to date.' : 'Collection updated.');
        }),
        manage.lastChild,
      );
    }
    section('Project copy · v' + installed.collectionVersion, manage, error);
    if (collectionId === 'openzeppelin') {
      const feedback = alertBox();
      section(
        'Signed wallet tests',
        create('p', 'Try a protected transfer with OpenZeppelin delegates or the Stellar demo wallet. Each draft saves a private environment and scenario. Start a worker when you replay.'),
        create('p', 'The demo wallet uses a temporary P-256 test authenticator. No browser passkey is requested.'),
        box('collection-tools',
          task('Draft multisig', feedback, () => draftWallet('07d')),
          task('Draft test authenticator', feedback, () => draftWallet('07e')),
        ),
        feedback,
      );
    }
  }
  if (def.id === 'trustless-work') {
    const address = input('', 'C…');
    const report = create('div');
    report.setAttribute('role', 'status');
    const inspect = task('Inspect testnet contract', error, async () => {
      report.replaceChildren();
      const { escrowInterface: result } = await send('inspectEscrow', { contract: address.value.trim() });
      if (!result) throw Error('Testnet contract unavailable.');
      report.append(create('p', 'Testnet ledger ' + result.ledger), create('code', result.digest),
        create('p', result.missing.length ? 'Local example functions missing here · ' + result.missing.join(', ')
          : 'All three local example call names are present. Review their arguments before adapting the scenario.'));
      for (const fn of result.functions) {
        const signature = create('code', fn.name + '(' + fn.inputs.join(', ') + ')');
        signature.title = 'Spec SHA-256 · ' + fn.signatureHash;
        report.append(box('collection-file', signature));
      }
    });
    section('Compare a deployed escrow', create('p',
      'Read the deployed WASM and compare its interface with the local example. No signing or submission.'),
      field('Testnet contract address', address), inspect, report);
  }
  section('Scenarios', ...def.scenarios.map((s) => create('p', s.name + ' · ' + s.presetRef)));
  if (def.variables.length) {
    const variables = create('dl');
    for (const v of def.variables) variables.append(create('dt', v.label), create('dd', v.default ?? '—'));
    section('Default inputs', variables);
  }
  section(
    'Pinned WASM · SHA-256',
    ...def.artifacts.map((a) => box('collection-file', create('b', a.fileName), create('code', a.sha256))),
  );
  section(
    'Allowed operations',
    box('collection-permissions', ...def.operations.map((op) => create('code', op))),
  );
  section('Source and license', create('p', def.attribution.source), create('p', def.attribution.license));
  panel.append(content);
}

type View = 'Collections' | 'Installed' | 'Offline fixtures' | 'Observations';

export function integrationsView(heading: HTMLElement) {
  const host = box('integrations-view lab');
  if (!playgroundState().loaded) {
    host.append(create('p', 'Loading collections…'));
    return host;
  }
  if (!playgroundState().available) {
    host.append(
      box(
        'collection-empty',
        glyph('blocks'),
        create('h2', 'No collections installed in this project'),
        create('p', 'Start the local Playground server to browse collections and replay fixtures.'),
        create('code', 'npm run dev:playground'),
      ),
    );
    return host;
  }
  let view: View = 'Collections';
  let quoteId = '';
  const error = alertBox();
  const body = box('collection-body');
  const toolbar = box('collection-toolbar');
  const filters = box('collection-filters');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', 'Integration views');
  const search = input('', 'Search collections');
  search.type = 'search';
  search.setAttribute('aria-label', 'Search collections');
  const searchBox = box('collection-search', glyph('search'), search);
  const reload = task(
    '',
    error,
    async () => {
      await syncLab();
      render();
    },
    'collection-reload',
  );
  reload.append(glyph('rotate-ccw-clock'));
  reload.title = 'Refresh integrations';
  reload.setAttribute('aria-label', reload.title);
  const upload = btn('Import fixture JSON', () => importFixtureFile(() => switchView('Offline fixtures')));
  upload.prepend(glyph('file-up'));
  heading.classList.add('integrations-heading');
  heading.append(
    create('p', 'Install local models of Stellar protocols and review each scenario before running it.'),
    box('actions', reload, upload),
  );
  toolbar.append(filters, searchBox);
  host.append(toolbar, error, body);

  function switchView(next: View) {
    view = next;
    search.value = '';
    error.replaceChildren();
    render();
  }

  function quoteTools(onChange: () => void) {
    const feedback = alertBox();
    const capture = task('Capture testnet quote', feedback, async () => {
      const result = await send('captureReflectorQuote', {});
      const quote = result.observation as { contentHash: string; simulationLedger: number };
      quoteId = data.observations?.find((o) => o.hash === quote.contentHash)?.id ?? '';
      if (!quoteId) throw Error('Could not find the captured quote. Refresh integrations and try again.');
      notify('Captured a read-only quote at ledger ' + quote.simulationLedger + '.');
      onChange();
    });
    const saved = task('Use saved capture', feedback, async () => {
      await send('useSavedReflectorCapture', {});
      quoteId = '';
      notify('Loaded the bundled Reflector quote from ledger 6,147,617.');
      onChange();
    });
    return box('quote-tools', box('collection-tools', capture, saved), feedback);
  }

  function prepareOracle(installed: InstalledCollection, preset: string) {
    openPanel(
      'Reflector · BTC/USD',
      'Choose a quote for your private scenario. Testnet capture only reads the price. You can also use the bundled quote offline.',
    );
    const feedback = alertBox();
    const picker = select(
      [
        ['', 'Bundled capture · ledger 6,147,617'],
        ...(data.observations ?? [])
          .filter((o) => o.kind === 'reflector-live-capture')
          .map((o): [string, string] => [o.id, 'Testnet · ' + o.observedAt]),
      ],
      quoteId,
    );
    picker.onchange = () => {
      quoteId = picker.value;
    };
    const launch = task(
      'Create scenario',
      feedback,
      () => openCollection(installed, preset, picker.value),
      'primary',
    );
    const form = box(
      'lab lab-dialog',
      field('BTC/USD observation', picker),
      quoteTools(() => {
        render();
        if (panel.open && form.isConnected) prepareOracle(installed, preset);
      }),
      feedback,
      launch,
    );
    panel.append(form);
  }

  function collectionCard(def: CollectionDefinition, installed?: InstalledCollection) {
    const info = catalog.get(def.id.split('-copy')[0]);
    const card = create('article');
    card.className = 'collection-card';
    card.setAttribute('aria-label', def.name);
    const title = box(
      'collection-title',
      create('h2', def.name),
      create('small', info?.category ?? 'Private scenario'),
    );
    const state = create(
      'span',
      installed ? (installed.edited ? 'Edited' : 'Installed') : 'v' + def.collectionVersion,
    );
    state.className = installed ? 'collection-installed' : 'collection-version';
    if (installed) state.prepend(glyph('check'));
    const meta = box(
      'collection-meta',
      glyph('box'),
      create('span', def.artifacts.length + ' WASM'),
      glyph('users'),
      create('span', def.actors.length + (def.actors.length === 1 ? ' actor' : ' actors')),
    );
    const controls = box('collection-controls');
    const details = btn(
      installed ? 'Manage' : 'Details',
      () => collectionDetails(def, installed, render),
      'collection-more',
    );
    details.append(glyph('chevron-right'));
    controls.append(details);
    const preset = def.scenarios[0]?.presetRef;
    if (installed && preset) {
      const launch = task(
        'Create scenario',
        error,
        async () => {
          if (preset === 'reflector-oracle') prepareOracle(installed, preset);
          else await openCollection(installed, preset, '');
        },
        'collection-launch',
      );
      launch.append(glyph('arrow-right'));
      controls.append(launch);
    } else if (!installed) {
      const install = task(
        'Install collection',
        error,
        async () => {
          const result = await send('installBundledCollection', { collectionId: def.id, replace: false });
          if (result.status === 'needs-choice') return chooseReplacement(def.id, result.diff, render);
          notify(def.name + ' installed in this project.');
          render();
        },
        'collection-install',
      );
      install.prepend(glyph('plus'));
      controls.append(install);
    }
    if (installed && preset) {
      const connect=task('Connect my contract', error,async()=>{
        const quote=preset==='reflector-oracle' && quoteId ? (await send('getObservation',{id:quoteId})).observation as Quote : undefined;
        await connectCollection(installed,quote);
      },'collection-connect');
      connect.prepend(glyph('link'));
      meta.append(connect);
    }
    card.append(
      box('collection-top', mark(info), title, state),
      create('p', info?.summary ?? def.description),
      meta,
      controls,
    );
    return card;
  }

  function render() {
    const { bundled, installed } = data.collections ?? { bundled: [], installed: [] };
    const fixtures = data.fixtures ?? [];
    const observations = data.observations ?? [];
    const counts: Record<View, number> = {
      Collections: bundled.length,
      Installed: installed.length,
      'Offline fixtures': fixtures.length,
      Observations: observations.length,
    };
    const filtering = view === 'Collections' || view === 'Installed';
    searchBox.hidden = !filtering;
    for (const button of filters.querySelectorAll('button')) {
      const key = button.getAttribute('aria-label') as View;
      button.setAttribute('aria-pressed', String(view === key));
      button.lastElementChild!.textContent = String(counts[key]);
    }
    body.replaceChildren();
    if (filtering) {
      const grid = box('collection-grid');
      const list = view === 'Installed' ? installed.map((c) => c.definition) : bundled;
      const query = search.value.trim().toLowerCase();
      for (const item of list) {
        const copy = installed.find((c) => c.collectionId === item.id);
        const def = copy?.definition ?? item;
        const info = catalog.get(def.id.split('-copy')[0]);
        if (
          query &&
          ![def.name, def.description, info?.category, info?.summary, ...def.scenarios.map((s) => s.name)]
            .join(' ')
            .toLowerCase()
            .includes(query)
        )
          continue;
        grid.append(collectionCard(def, copy));
      }
      if (grid.childElementCount) body.append(grid);
      else if (query)
        body.append(
          box(
            'collection-empty',
            glyph('search'),
            create('h2', 'No matching collections'),
            btn('Clear search', () => {
              search.value = '';
              render();
              search.focus();
            }),
          ),
        );
      else if (view === 'Installed')
        body.append(
          box(
            'collection-empty',
            glyph('blocks'),
            create('h2', 'No collections installed in this project'),
            create('p', 'Choose a collection to get an editable copy with its own inputs.'),
            btn('Browse collections', () => switchView('Collections')),
          ),
        );
      else
        body.append(
          box(
            'collection-empty',
            create('p', data.collections ? 'No bundled collections available.' : 'Loading collections…'),
          ),
        );
    } else if (view === 'Offline fixtures') {
      body.append(
        create(
          'p',
          'Replay a saved scenario using only captured reads. Missing dependencies stop the replay.',
        ),
      );
      if (!fixtures.length)
        body.append(
          box(
            'collection-empty',
            glyph('database'),
            create('h2', 'No offline fixtures yet'),
            create(
              'p',
              'Run a scenario with capture enabled, then select Save offline fixture in the run inspector.',
            ),
          ),
        );
      for (const f of fixtures) {
        const replay = task('Replay offline', error, () => replayStoredFixture(f.id));
        replay.prepend(glyph('play'));
        const step = task('Step through', error, async () => {
          const result = await send('getFixture', { fixtureId: f.id });
          await replayOfflineFixture(result.fixture, false, false);
        });
        const download = task('Download', error, async () => {
          const result = await send('getFixture', { fixtureId: f.id });
          downloadJson(f.name, result.fixture);
        });
        body.append(
          box(
            'collection-row',
            box(
              '',
              create('h2', f.name),
              create('p', f.observations + ' observations · ' + f.hash.slice(0, 12) + '…'),
            ),
            box('collection-tools', download, step, replay),
          ),
        );
      }
    } else {
      body.append(
        box(
          'collection-row',
          box(
            '',
            create('h2', 'Reflector · BTC/USD'),
            create('p', 'Capture a read-only testnet quote or load the bundled quote from ledger 6,147,617.'),
          ),
          quoteTools(render),
        ),
      );
      if (!observations.length)
        body.append(
          box(
            'collection-empty',
            glyph('activity'),
            create('h2', 'No observations yet'),
            create('p', 'Your saved quotes will appear here.'),
          ),
        );
      for (const item of observations) {
        const title =
          item.kind === 'reflector-live-capture'
            ? 'BTC/USD · Testnet'
            : item.kind === 'reflector-saved-capture'
              ? 'BTC/USD · Bundled capture'
              : item.kind;
        const line = box(
          'collection-row',
          box('', create('h2', title), create('p', item.observedAt)),
          create('code', item.hash.slice(0, 12) + '…'),
        );
        line.title = item.hash;
        body.append(line);
      }
    }
  }
  for (const name of ['Collections', 'Installed', 'Offline fixtures', 'Observations'] as const) {
    const button = btn(name, () => switchView(name));
    button.setAttribute('aria-label', name);
    button.append(create('span'));
    filters.append(button);
  }
  search.oninput = render;
  render();
  return host;
}
