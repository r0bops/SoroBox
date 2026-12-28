import { send, data, box, btn, alertBox, warn, field, input, select, details } from './lab-controls';
import { playgroundState, refreshPlayground } from './playground';
import { navigateWorkspace } from './routes';
import { create, openPanel, panel, option, notify } from './ui';

interface ContractWithVersions {
  id: string;
  name: string;
  revision: number;
  archived: boolean;
  currentVersionId: string | null;
  baselineVersionId: string | null;
  versions: VersionShape[];
  usage?: { scenarios: number; runs: number; suites: number };
}
interface AbiDiffShape {
  classification: string;
  counts: Record<string, number>;
  note: string;
  affectedSteps?: Array<{ stepId: string; fn: string; reason: string }>;
  changes?: Array<{ kind: string; path: string; summary: string; category: string; before?: string; after?: string }>;
}

interface VersionShape {
  id: string;
  label: string;
  artifactPin: { artifactId: string; sha256: string; fileName: string; requiredProtocol: number };
  abiFingerprint: string;
  provenance: { kind: string; source: string; importedAt: string };
  createdAt: string;
  usage?: { scenarios: number; runs: number; suites: number };
  pointerRoles?: Array<'current' | 'baseline'>;
}

function record(value: unknown): Record<string, unknown> {
  return (value ?? {}) as Record<string, unknown>;
}

function registerDialog(contracts: ContractWithVersions[], load: () => Promise<void>, artifactId?: string, suggestedContract?: string) {
  if (!playgroundState().artifacts.length) {
    notify('Upload or import a verified WASM artifact first.');
    return;
  }
  openPanel('Pin artifact as a contract version', 'Versions pin an immutable SHA-256 artifact, ABI fingerprint and provenance. Re-importing identical bytes opens the existing version.');
  const artifactChoices = playgroundState().artifacts.map(
    (artifact) => [artifact.id, `${artifact.fileName} · ${artifact.sha256.slice(0, 12)}… · Protocol ${artifact.requiredProtocol}`] as [string, string],
  );
  const artifactSelect = select(artifactChoices, artifactId);
  const contractChoices: Array<[string, string]> = contracts.map((contract) => [contract.id, contract.name]);
  const contractSelect = select([['', 'Create a new logical contract…'], ...contractChoices], contracts.find((c) => c.name === suggestedContract)?.id);
  const newName = input(suggestedContract ?? '');
  newName.placeholder = 'New contract name';
  newName.setAttribute('aria-label', 'New contract name');
  const label = input('');
  label.placeholder = 'v1 (optional)';
  label.setAttribute('aria-label', 'Version label');
  const message = alertBox();
  const save = btn('Register version', async () => {
    save.disabled = true;
    message.textContent = '';
    try {
      const artifact = playgroundState().artifacts.find((item) => item.id === artifactSelect.value);
      if (!artifact) throw Error('Choose a verified artifact.');
      await send('registerVersion', {
        ...(contractSelect.value ? { contractId: contractSelect.value } : { contractName: newName.value.trim() }),
        ...(label.value.trim() ? { label: label.value.trim() } : {}),
        artifactId: artifact.id,
        provenance: { kind: 'local-upload', source: 'Contracts page version registration' },
      });
      panel.close();
      notify('Version pinned.');
      await load();
    } catch (e) {
      warn(message, e);
      save.disabled = false;
    }
  });
  contractSelect.onchange = () => {
    newName.hidden = Boolean(contractSelect.value);
  };
  newName.hidden = Boolean(contractSelect.value);
  panel.append(
    field('Artifact', artifactSelect),
    field('Contract', contractSelect),
    field('New contract name', newName),
    field('Version label', label),
    message,
    box('actions', save),
  );
}

export async function pinArtifact(artifactId: string) {
  const artifact = playgroundState().artifacts.find(item => item.id === artifactId);
  if (!artifact) throw Error('The verified artifact is unavailable. Reopen Contracts and try again.');
  const result = await send('listVersions', {});
  registerDialog((result.contracts as ContractWithVersions[]) ?? [], async () => {
    navigateWorkspace('contracts', 'versions/all');
  }, artifact.id, artifact.fileName.replace(/\.wasm$/i, '').slice(0, 32));
}

export function versionsView() {
  const root = box('lab versions-view');
  const error = alertBox();
  const status = box('lab-note');
  status.setAttribute('role', 'status');
  const content = box('lab-stack');
  root.append(error, status, content);
  let contracts: ContractWithVersions[] = [];
  let busy = false;

  async function load() {
    try {
      await refreshPlayground();
      const result = await send('listVersions', {});
      contracts = (result.contracts as ContractWithVersions[] | undefined) ?? [];
      if (!root.isConnected) return;
      render();
    } catch (e) {
      warn(error, e);
    }
  }

  function chooseScenario(): HTMLSelectElement {
    const options: Array<[string, string]> = [['', 'Choose a saved scenario…']];
    for (const scenario of data.scenarios) options.push([scenario.id, scenario.name]);
    return select(options);
  }

  function openAddContract() {
    openPanel('Add logical contract', 'A logical contract groups immutable artifact versions. Names must be unique in this project.');
    const name = input('', 'e.g. vault');
    name.setAttribute('aria-label', 'Contract name');
    const message = alertBox();
    const save = btn('Create contract', async () => {
      save.disabled = true;
      try {
        await send('createContract', { contractName: name.value.trim() });
        panel.close();
        notify('Logical contract created.');
        await load();
      } catch (e) {
        warn(message, e);
        save.disabled = false;
      }
    });
    panel.append(field('Contract name', name), message, box('actions', save));
    name.focus();
  }

  function openRegisterArtifact(artifactId?: string, suggestedContract?: string) {
    registerDialog(contracts, load, artifactId, suggestedContract);
  }

  async function compareAbi(contract: ContractWithVersions, a: string, b: string, scenarioId: string, target: HTMLElement) {
    target.replaceChildren('Comparing interfaces…');
    try {
      const result = await send('compareAbi', { versionA: a, versionB: b, ...(scenarioId ? { scenarioId } : {}) });
      const diff = result.comparison as unknown as AbiDiffShape;
      target.replaceChildren();
      target.append(create('strong', `Interface classification: ${diff.classification}`));
      target.append(
        create('p', `identical ${diff.counts.identical} · additive ${diff.counts.additive} · breaking ${diff.counts.breaking} · unknown ${diff.counts.unknown}`),
        create('p', diff.note),
      );
      if (diff.affectedSteps?.length)
        target.append(create('p', 'Affected scenario steps: ' + diff.affectedSteps.map((s) => `${s.stepId} (${s.reason})`).join(', ')));
      if (diff.changes?.length) {
        const list = create('ul');
        for (const change of diff.changes.slice(0, 60)) {
          list.append(create('li', `[${change.kind}/${change.category}] ${change.path} — ${change.summary}${change.before !== undefined ? ` (${change.before} → ${change.after ?? ''})` : ''}`));
        }
        target.append(create('p', `${diff.changes.length} change(s):`), list);
      } else target.append(create('p', 'No interface differences were found.'));
      target.append(create('p', 'An ABI match gives no guarantee of matching behavior. Run the paired A/B replay to compare execution.'));
    } catch (e) {
      target.replaceChildren();
      const err = create('p', e instanceof Error ? e.message : 'ABI comparison failed.');
      err.setAttribute('role', 'alert');
      target.append(err);
    }
  }

  async function runAb(contract: ContractWithVersions, a: string, b: string, scenarioId: string, alias: string, target: HTMLElement) {
    if (busy) return;
    if (!scenarioId) {
      target.textContent = 'Choose a saved scenario to replay against both versions.';
      return;
    }
    busy = true;
    target.replaceChildren('Capturing the baseline, then running both versions on private workers…');
    try {
      const result = await send('compareVersions', {
        contractId: contract.id,
        versionA: a,
        versionB: b,
        scenarioId,
        ...(alias.trim() ? { alias: alias.trim() } : {}),
      });
      const comparison = record(result.comparison);
      const runs = record(comparison.runs);
      const review = record(comparison.comparison);
      const verdict = record(review.verdict);
      const recommendation = record(comparison.recommendation);
      target.replaceChildren();
      target.append(
        create('strong', 'Paired A/B replay · ' + String(verdict.matched ? 'outputs matched' : 'divergence found')),
        create('p', String(verdict.summary ?? '')),
        create('p', record(review.comparability).controlled ? 'Controlled comparison' : 'Uncontrolled comparison'),
        create('strong', 'Release check · ' + String(recommendation.status ?? 'blocked').toUpperCase()),
        create('p', String(recommendation.message ?? 'Missing comparison evidence.')),
      );
      if (comparison.fixtureHash) {
        target.append(create('code', 'Shared capture · ' + comparison.fixtureHash),
          create('p', 'Both workers replay the baseline observations offline. Only the selected code can change.'),
          btn('Open baseline capture', () => navigateWorkspace('playground', 'run/' + comparison.captureRunId)));
      }
      if (review.firstDivergence) {
        const change = record(review.firstDivergence);
        const compact = (value: unknown) => (JSON.stringify(record(value).value ?? value) ?? 'missing').slice(0, 160);
        target.append(create('strong', `First divergence · ${change.stepId} · ${change.field}`),
          create('code', `${compact(change.baseline)} → ${compact(change.branch)}`),
          details('Divergence evidence', create('pre', JSON.stringify(change, null, 2))));
      }
      if (comparison.addressMapping) {
        target.append(details('Generated address mapping', create('pre', JSON.stringify(comparison.addressMapping, null, 2))));
      }
      const openA = btn('Open report A', () => navigateWorkspace('inspector', 'run/' + String(record(runs.a).id)));
      const openB = btn('Open report B', () => navigateWorkspace('inspector', 'run/' + String(record(runs.b).id)));
      target.append(box('actions lab-actions', openA, openB));
    } catch (e) {
      target.replaceChildren();
      const err = create('p', e instanceof Error ? e.message : 'Paired replay failed.');
      err.setAttribute('role', 'alert');
      target.append(err);
    } finally {
      busy = false;
    }
  }

  async function runUpgrade(
    contract: ContractWithVersions,
    oldId: string,
    newId: string,
    scenarioId: string,
    reject: boolean,
    actor: string,
    preFn: string,
    postFn: string,
    target: HTMLElement,
  ) {
    if (busy) return;
    if (!scenarioId) {
      target.textContent = 'Choose a saved scenario whose environment and deployment alias will be used for the disposable branch.';
      return;
    }
    busy = true;
    target.replaceChildren('Running upgrade experiment on a disposable private branch (parent not mutated)…');
    try {
      const result = await send('upgradeExperiment', {
        oldVersionId: oldId,
        newVersionId: newId,
        scenarioId,
        reject,
        ...(actor ? { authorityActor: actor } : {}),
        ...(preFn.trim() ? { preconditionFn: preFn.trim() } : {}),
        ...(postFn.trim() ? { postconditionFn: postFn.trim() } : {}),
        ...(reject ? { expectRejection: { domain: 'any', ...(actor ? { actor } : {}) } } : {}),
      });
      const experiment = record(result.experiment ?? result.upgrade);
      target.replaceChildren();
      target.append(
        create(
          'strong',
          reject
            ? `Rejected upgrade observed: ${experiment.rejectionObserved ? 'yes' : 'no'} · code identity preserved: ${experiment.identityVerified ? 'yes' : 'no'}`
            : `Upgrade accepted: ${experiment.accepted ? 'yes' : 'no'} · code identity verified: ${experiment.identityVerified ? 'yes' : 'no'}`,
        ),
        create('p', `Old SHA-256 ${String(experiment.oldSha256).slice(0, 12)}… → candidate ${String(experiment.newSha256).slice(0, 12)}… · alias ${String(experiment.alias)}`),
        create('p', `State preserved after upgrade: ${experiment.statePreserved === undefined ? 'not evaluated (no pre/post read configured)' : experiment.statePreserved ? 'yes' : 'no'}`),
      );
      if (experiment.pre && experiment.post) {
        target.append(details('Pre / post state', create('pre', JSON.stringify({ pre: experiment.pre, post: experiment.post }, null, 2))));
      }
      if (experiment.report) {
        const reportId = String(record(experiment.report).id);
        target.append(box('actions lab-actions', btn('Open experiment report', () => navigateWorkspace('playground', 'run/' + reportId))));
      }
      target.append(create('p', 'The parent session and current/baseline pointers were not modified.'));
    } catch (e) {
      target.replaceChildren();
      const err = create('p', e instanceof Error ? e.message : 'Upgrade experiment failed.');
      err.setAttribute('role', 'alert');
      target.append(err);
    } finally {
      busy = false;
    }
  }

  function contractCard(contract: ContractWithVersions): HTMLElement {
    const card = box('lab-card contract-card');
    const versions = contract.versions as unknown as VersionShape[];
    const head = box('lab-inline');
    head.append(create('strong', contract.name + (contract.archived ? ' · ARCHIVED' : '')));
    const usage = contract.usage ?? { scenarios: 0, runs: 0, suites: 0 };
    head.append(create('small', `${versions.length} version(s) · used by ${usage.scenarios} scenario(s), ${usage.runs} run(s), ${usage.suites} suite(s)`));
    card.append(head);
    const versionChoices = versions.map((v) => [v.id, `${v.label} · ${v.artifactPin.sha256.slice(0, 12)}…`] as [string, string]);
    for (const version of versions) {
      const row = box('version-row');
      const summary = box('version-summary');
      summary.append(
        create('b', version.label),
        create('code', version.artifactPin.sha256),
        create('small', `${version.artifactPin.fileName} · Protocol ${version.artifactPin.requiredProtocol} · ${version.provenance.kind} · ${new Date(version.createdAt).toLocaleString()}`),
      );
      const roles = version.pointerRoles ?? [];
      if (roles.length) summary.append(create('span', ' ' + roles.map((role) => role.toUpperCase()).join(' / ')));
      const rowActions = box('actions lab-actions');
      const move = async (pointer: 'current' | 'baseline') => {
        try {
          await send('setVersionPointer', { contractId: contract.id, pointer, versionId: version.id, expectedRevision: contract.revision });
          notify(`Moved ${pointer} pointer to ${version.label}. Future scenario defaults use the new pointer.`);
          await load();
        } catch (e) {
          warn(error, e);
        }
      };
      rowActions.append(
        btn('Set current', () => void move('current')),
        btn('Set baseline', () => void move('baseline')),
        btn('Remove version', async () => {
          try {
            await send('removeVersion', { versionId: version.id });
            notify('Version removed.');
            await load();
          } catch (e) {
            warn(error, e);
          }
        }),
      );
      row.append(summary, rowActions);
      card.append(row);
    }
    const toolbar = box('actions lab-actions');
    toolbar.append(
      btn(contract.archived ? 'Unarchive contract' : 'Archive contract', async () => {
        try {
          await send('archiveContract', { contractId: contract.id, archived: !contract.archived });
          await load();
        } catch (e) {
          warn(error, e);
        }
      }),
    );
    card.append(toolbar);

    if (versions.length >= 2) {
      const scenarioSelect = chooseScenario();
      const a = select(versionChoices, versions[1]?.id);
      const b = select(versionChoices, versions[0]?.id);
      a.setAttribute('aria-label', 'Version A');
      b.setAttribute('aria-label', 'Version B');
      const aliasInput = input('');
      aliasInput.placeholder = 'Deployment alias (auto if single)';
      aliasInput.setAttribute('aria-label', 'Deployment alias to replace');
      const abiOutput = box('lab-note');
      abiOutput.setAttribute('role', 'status');
      card.append(
        details(
          'Compare interfaces and behavior',
          box('lab-inline', field('Version A', a), field('Version B', b), field('Scenario', scenarioSelect), field('Target alias', aliasInput)),
          box(
            'actions lab-actions',
            btn('Compare ABI', () => {
              void compareAbi(contract, a.value, b.value, scenarioSelect.value, abiOutput);
            }),
            btn('Run A/B replay', () => {
              void runAb(contract, a.value, b.value, scenarioSelect.value, aliasInput.value, abiOutput);
            }),
          ),
          abiOutput,
        ),
      );
    }
    if (versions.length >= 2) {
      const oldV = select(versionChoices, versions[1]?.id);
      const newV = select(versionChoices, versions[0]?.id);
      oldV.setAttribute('aria-label', 'Installed version');
      newV.setAttribute('aria-label', 'Candidate version');
      const scenarioSelect = chooseScenario();
      const actor = input('');
      actor.placeholder = 'Signer actor (defaults to scenario deployer)';
      actor.setAttribute('aria-label', 'Upgrade signer actor');
      const preFn = input('get');
      preFn.setAttribute('aria-label', 'Precondition read function');
      const postFn = input('get');
      postFn.setAttribute('aria-label', 'Postcondition read function');
      const reject = create('input');
      reject.type = 'checkbox';
      reject.setAttribute('aria-label', 'Attempt rejected upgrade');
      const upgradeOutput = box('lab-note');
      upgradeOutput.setAttribute('role', 'status');
      const rejectLabel = create('label');
      rejectLabel.append(reject, ' Attempt rejected upgrade (wrong authority / expect rejection)');
      const runUpgradeButton = btn('Run upgrade experiment', () => {
        void runUpgrade(contract, oldV.value, newV.value, scenarioSelect.value, reject.checked, actor.value, preFn.value, postFn.value, upgradeOutput);
      });
      card.append(
        details(
          'Upgrade in place experiment (disposable branch)',
          create('p', 'Exercises a verified contract upgrade entry point on a disposable private branch, verifies executable identity after the write and preserves evidence on failure. Available only for upgradeable contracts.'),
          box('lab-inline', field('Installed', oldV), field('Candidate', newV), field('Scenario', scenarioSelect)),
          box('lab-inline', field('Signer actor', actor), field('Precondition read', preFn), field('Postcondition read', postFn)),
          rejectLabel,
          box('actions lab-actions', runUpgradeButton),
          upgradeOutput,
        ),
      );
    }
    return card;
  }

  function render() {
    content.replaceChildren();
    const toolbar = box('actions lab-actions');
    toolbar.append(btn('Add contract', openAddContract), btn('Register artifact version', () => openRegisterArtifact()));
    content.append(toolbar);
    if (!contracts.length) {
      content.append(
        box(
          'lab-card',
          create('strong', 'No logical contracts yet'),
          create('p', 'Upload a WASM artifact, then pin it as a version. Legacy artifacts are migrated once into stable verified versions without deleting records.'),
        ),
      );
    } else {
      for (const contract of contracts) content.append(contractCard(contract));
    }
    const registered = new Set(contracts.flatMap((contract) => contract.versions.map((v) => v.artifactPin.artifactId)));
    const available = playgroundState().artifacts.filter((artifact) => !registered.has(artifact.id));
    if (available.length) {
      const migrateButton = btn('Migrate legacy artifacts into versions', async () => {
        try {
          const result = await send('migrateLegacyVersions', {});
          notify(`Migrated ${String(record(result).migratedVersions ?? 0)} legacy artifact(s).`);
          await load();
        } catch (e) {
          warn(error, e);
        }
      });
      content.append(migrateButton);
      const group = details(
        `Unregistered verified artifacts (${available.length})`,
        ...available.map((artifact) => {
          const line = box('lab-inline');
          line.append(
            create('code', `${artifact.fileName} · ${artifact.sha256.slice(0, 12)}…`),
            btn('Pin as version', () => openRegisterArtifact(artifact.id, artifact.fileName.replace(/\.wasm$/i, '').slice(0, 32))),
          );
          return line;
        }),
      );
      content.append(group);
    }
  }

  void load();
  return root;
}
