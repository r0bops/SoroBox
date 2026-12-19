import type { Entry, Environment, LabRun } from '../src/core/lab-types';
import type { PlaygroundArtifact } from '../src/core/playground-types';
import { box, btn, details, display, input } from './lab-controls';
import { create } from './ui';
import icons from './icons.json';
import './workbench.css';

export function glyph(name: keyof typeof icons) {
  const icon = create('i');
  icon.innerHTML = icons[name];
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

function heading(icon: keyof typeof icons, text: string) {
  return box('bench-title', glyph(icon), create('h3', text));
}

export function functionList(
  artifact?: PlaygroundArtifact,
  selected?: string,
  choose?: (name: string) => void,
) {
  const functions = artifact?.functions ?? [];
  const title = heading('braces', 'Functions');
  title.append(create('small', String(functions.length)));
  const pane = box('bench-functions', title);
  if (!functions.length) {
    pane.append(
      create('p', artifact ? 'No exported functions.' : 'Upload a contract to browse its functions.'),
    );
    return pane;
  }
  const search = input('', 'Filter functions');
  search.type = 'search';
  search.setAttribute('aria-label', 'Filter functions');
  const list = box('bench-list');
  const rows = functions.map((method) => {
    const row = btn('', () => {
      if (choose) choose(method.name);
      else {
        const expanded = row.getAttribute('aria-expanded') !== 'true';
        row.setAttribute('aria-expanded', String(expanded));
        description.hidden = !expanded;
      }
    });
    row.append(create('b', 'ƒ'), create('span', method.name));
    row.title = method.unsupportedReason || method.signature;
    row.setAttribute('aria-label', method.name);
    const description = box(
      'bench-doc',
      create('code', method.signature),
      create('p', method.unsupportedReason || method.doc),
    );
    description.hidden = true;
    if (choose) {
      row.disabled = !method.callable;
      row.setAttribute('aria-pressed', String(selected === method.name));
    } else row.setAttribute('aria-expanded', 'false');
    if (!method.callable) row.append(create('small', 'Unsupported'));
    const item = box('', row, description);
    list.append(item);
    return item;
  });
  const none = create('p', 'No matching functions');
  none.hidden = true;
  search.oninput = () => {
    rows.forEach(
      (row, i) => (row.hidden = !functions[i].name.toLowerCase().includes(search.value.trim().toLowerCase())),
    );
    none.hidden = rows.some((row) => !row.hidden);
  };
  pane.append(search, list, none);
  return pane;
}

export function actorsView(env?: Environment) {
  const pane = box('bench-actors', heading('users', 'Actors'));
  if (!env) pane.append(create('p', 'Choose an environment to see its actors and starting funds.'));
  else {
    pane.append(create('p', env.name + ' · Starting XLM'));
    for (const actor of env.actors) {
      const row = box('bench-stat', create('span', actor.name), create('b', actor.xlm));
      row.title = actor.address;
      pane.append(row);
    }
  }
  return pane;
}

// Pair only equivalent successful observations. A preview or write return
// cannot establish what a later read of the same contract will return.
function observations(run: LabRun) {
  const latest = new Map<string, Entry>();
  const reads: { entry: Entry; previous?: Entry; stale: string }[] = [];
  const write = run.entries.findLastIndex((e) => e.receipt || e.errorInfo?.domain === 'unknown_write');
  run.entries.forEach((entry, i) => {
    if (
      !['read', 'assert'].includes(entry.step.kind) ||
      entry.error ||
      entry.pending ||
      entry.skipped ||
      entry.rejected ||
      !entry.result
    )
      return;
    const key = JSON.stringify([
      entry.deployment,
      entry.artifactSha256,
      entry.step.actor,
      entry.step.fn,
      entry.args,
    ]);
    reads.push({
      entry,
      previous: latest.get(key),
      stale:
        i < write
          ? 'Read again after write'
          : i < (run.lastAdvance?.afterEntries ?? 0)
            ? 'Read again after ledger advance'
            : '',
    });
    latest.set(key, entry);
  });
  return { reads, latest: new Set(latest.values()) };
}

function readRow(entry: Entry, previous?: Entry, stale = '') {
  const label =
    entry.step.actor + ' · ' + entry.step.fn + '(' + (entry.args ?? []).map(display).join(', ') + ')';
  const row = box(
    'bench-read',
    create('small', label),
    create('code', (previous ? display(previous.result) + ' → ' : '') + display(entry.result)),
  );
  if (stale) row.append(create('small', stale));
  return row;
}

export function inspector(run: LabRun, alias: string, token?: HTMLElement) {
  const pane = box('bench-inspector', heading('database', 'State inspector'));
  const { reads, latest } = observations(run);
  const digest = run.deployments?.find((d) => d.alias === alias)?.artifactSha256;
  const current = reads.filter(
    ({ entry }) =>
      entry.deployment === alias && latest.has(entry) && (!digest || entry.artifactSha256 === digest),
  );
  pane.append(create('p', alias + ' · Last observed reads'));
  for (const { entry, previous, stale } of current.reverse()) pane.append(readRow(entry, previous, stale));
  if (!current.length)
    pane.append(
      box('bench-hint', 'Use Read to capture a value. Repeat the same read after a write to compare.'),
    );
  if (token) pane.append(token);
  const recent = run.entries.findLast((e) => e.deployment === alias && !e.skipped);
  const sim = recent?.simulation;
  if (sim) {
    pane.append(heading('activity', 'Resources'), create('p', recent!.step.fn + ' · Latest simulation'));
    for (const [name, value] of [
      ['Minimum fee', sim.fee != null ? sim.fee + ' stroops' : null],
      ['CPU instructions', sim.resources?.cpuInsns ?? sim.resources?.instructions],
      ['Memory (bytes)', sim.resources?.memBytes],
      ['Auth entries', sim.auth],
      ['Events', sim.events],
      ['Diagnostics', sim.diagnostics],
    ])
      if (value != null)
        pane.append(box('bench-stat', create('span', String(name)), create('b', String(value))));
  }
  pane.append(actorsView(run.setup.environment));
  return pane;
}

export function writeEvidence(entry: Entry) {
  const rows = entry.storage ?? [];
  const panel = details(
    'Storage writes · ' + rows.length + ' · ' + (entry.deployment ?? 'contract') + '.' + entry.step.fn,
  );
  for (const item of rows) {
    const row = box('bench-change');
    for (const [label, value] of [
      ['Before', item.before],
      ['After', item.after],
    ]) {
      row.append(box('', create('b', label), create('code', value)));
    }
    panel.append(create('code', item.key), row);
  }
  return panel;
}

export function outputDock(run: LabRun, history: () => HTMLElement, runtime: HTMLElement) {
  const bar = box('bench-switch');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Worker output');
  const content = box('bench-output');
  const dock = box('bench-dock', bar, content);
  const sections: [string, () => HTMLElement][] = [
    ['Console', history],
    ['Logs', () => box('', ...run.logs.map((line) => create('code', line)).reverse())],
    [
      'Transactions',
      () => {
        const list = box('');
        for (const entry of run.entries.slice().reverse()) {
          const receipt = entry.receipt;
          if (receipt)
            list.append(
              details(
                entry.deployment + '.' + entry.step.fn + ' · ' + receipt.status,
                create('code', receipt.hash),
                create(
                  'p',
                  'Ledger ' +
                    (receipt.ledger ?? 'unavailable') +
                    ' · Changes ' +
                    (receipt.appliedChanges ?? 'unavailable'),
                ),
              ),
            );
        }
        if (!list.childElementCount)
          list.append(create('p', 'No call receipts yet. Deployment receipts are in Runtime.'));
        return list;
      },
    ],
    [
      'State changes',
      () => {
        const list = box(
          '',
          create('p', 'Comparisons of matching reads by contract, code, function, actor and arguments.'),
        );
        const writes = run.entries.filter((e) => e.storage?.length);
        if (writes.length) {
          list.prepend(...writes.reverse().map(writeEvidence));
        }
        const pairs = observations(run).reads.filter((r) => r.previous);
        for (const { entry, previous } of pairs.reverse())
          list.append(
            box('bench-diff', create('b', entry.deployment || 'contract'), readRow(entry, previous)),
          );
        if (!pairs.length) list.append(create('p', 'Repeat a read to see before and after values.'));
        return list;
      },
    ],
    ['Runtime', () => runtime],
  ];
  for (const [name, render] of sections) {
    const button = btn(name, () => {
      for (const other of bar.querySelectorAll('button'))
        other.setAttribute('aria-pressed', String(other === button));
      content.replaceChildren(render());
      content.scrollTop = 0;
    });
    bar.append(button);
  }
  bar.querySelector('button')!.click();
  return dock;
}
