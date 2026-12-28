import type { SuiteDefinition } from '../src/core/suite';
import { box, btn } from './lab-controls';
import { detail, diff, eventSections, openRegression, readProof, resumeRegression } from './regression';
import { navigateWorkspace } from './routes';
import { create } from './ui';

type Preview = 'suites' | 'inspector' | 'comparisons' | 'versions' | 'snapshots' | 'integrations';

function link(label: string, path: string) {
  const a = create('a', label);
  a.href = path;
  return a;
}

async function deposits(body: HTMLElement) {
  const response = await fetch('/offline-deposits.sorobox.json');
  if (!response.ok) throw Error('Deposit fixtures unavailable.');
  const { playground } = await response.json();
  const suite: SuiteDefinition = playground.registry.suites[0];
  const fixtures: { name: string; contentHash: string; observations: unknown[] }[] = playground.fixtures;
  body.append(
    create('h3', suite.name),
    create(
      'p',
      fixtures.length +
        ' fixtures · Each case starts with 100 units. Expand a case to inspect its expected balances and captured reads.',
    ),
  );
  for (const entry of suite.entries) {
    for (const row of entry.cases) {
      const fixture = fixtures.find((f) => f.name.endsWith(entry.id + '/' + row.id));
      const action = row.expect?.find((e) => e.stepId === entry.id);
      const label =
        'deposit(' +
        row.values.amount +
        ') · ' +
        action?.outcome +
        (action?.code != null ? ' · contract error #' + action.code : '');
      const expectations = (row.expect ?? [])
        .filter((e) => e.equals)
        .map((e) => e.stepId + ' = ' + e.equals!.value);
      if (fixture) expectations.push(fixture.observations.length + ' captured reads', fixture.contentHash);
      body.append(detail(label, expectations.join('\n')));
    }
  }
  const download = link('Download the offline project', '/offline-deposits.sorobox.json');
  download.download = 'offline-deposits.sorobox.json';
  body.append(download, create('p', 'Open the project locally to run the suite on private workers.'));
}

async function render(body: HTMLElement, kind: Preview, id?: string) {
  if (kind === 'suites') return deposits(body);
  if (kind === 'integrations') {
    body.append(
      create('h3', 'Integration collections require the local Playground'),
      create(
        'p',
        'Preview the escrow and oracle scenarios in the demo workspace. Install collections and replay fixtures locally with Docker.',
      ),
      link('Trustless Work Escrow', '/demo/playground?preset=trustless-work-escrow'),
      link('Reflector Oracle', '/demo/playground?preset=reflector-oracle'),
    );
    return;
  }
  const proof = await readProof(id);
  const { original, fixed } = proof.result;
  body.append(
    create(
      'h3',
      proof.tx.fn + ' · ' + (proof.origin.kind === 'private' ? 'Private invocation' : 'Testnet invocation'),
    ),
    detail('Transaction and arguments', [proof.tx.hash, proof.tx.contract, ...proof.tx.args].join('\n')),
    create(
      'p',
      (proof.origin.history ? 'Previous ledger ' : 'Captured at reproduction · Ledger ') +
        original.ledger.toLocaleString('en-US') +
        ' · ' +
        proof.reads.observations.length +
        ' captured reads',
    ),
  );
  if (kind === 'snapshots') {
    body.append(
      create(
        'p',
        'This recording contains the starting reads for one call. Create and restore full worker checkpoints in a local sandbox.',
      ),
      detail('Captured ledger reads', JSON.stringify(proof.reads.observations, null, 2)),
    );
  } else {
    const cards = box('orbit-results');
    for (const [title, run] of [
      ['Original', original],
      ['Fixed', fixed],
    ] as const) {
      const card = box('', create('b', title + ' · ' + run.status), create('small', run.sha256));
      if (kind === 'inspector')
        card.append(
          create('p', run.writes + ' ledger changes'),
          detail(run.error ? 'Failure log' : 'Return XDR', run.error ?? run.returnXdr ?? 'No return value'),
        );
      cards.append(card);
    }
    body.append(cards);
    if (kind === 'versions') {
      body.append(
        create(
          'p',
          'These are the two WASM digests from the walkthrough. Pin builds in a local project to compare their ABIs.',
        ),
      );
    } else {
      body.append(diff(original, fixed), ...eventSections(original, fixed));
      for (const [title, run] of [
        ['Original', original],
        ['Fixed', fixed],
      ] as const)
        run.storage.forEach((c, i) =>
          body.append(
            detail(
              title + ' · Storage change ' + (i + 1),
              c.key + '\n\nBefore\n' + c.before + '\n\nAfter\n' + c.after,
            ),
          ),
        );
    }
  }
  if (id) body.append(btn('Return to proof and export', () => resumeRegression(proof)));
  const next = kind === 'inspector' ? 'comparisons' : 'inspector';
  body.append(
    btn(next === 'inspector' ? 'Inspect both runs' : 'Compare both runs', () =>
      navigateWorkspace(next, 'proof/' + proof.digest),
    ),
  );
}

export function recordedPreview(kind: Preview, id?: string) {
  const body = box('orbit-content');
  const root = box(
    'orbit recorded-preview',
    box(
      'orbit-links',
      create('b', 'Recorded preview'),
      btn('Failed TX → Proven Fix', openRegression),
      link('Docker setup', '/docs/installation#compose'),
    ),
    create('small', 'Read-only evidence · No worker running in this preview'),
    body,
  );
  const status = create('p', 'Loading recording…');
  root.append(status);
  void render(body, kind, id)
    .then(() => status.remove())
    .catch((e) => {
      status.textContent = e.message;
    });
  return root;
}
