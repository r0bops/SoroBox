import type { StageRun, StageSnapshot } from '../src/core/stage1-types';
import { create, openPanel, panel } from './ui';
import { testConsole } from './stage1-console';
import './stage1.css';

// The CLI emits phases 1–8 after checking the runtime and fixtures.
const sequence = [
  ['Preflight', 'Verify Node, the SDK, Soroban Fork and the two Statebox artifacts.', /^(runtime|fixture)\./],
  [
    'Start workers',
    'Start A and B with separate containers, read relays and networks.',
    /^(worker\.(?![ab]\.deploy)|routing\.no_host)/,
  ],
  [
    'Deploy Statebox',
    'Upload the same Protocol 25 contract to both private workers.',
    /^worker\.[ab]\.deploy/,
  ],
  [
    'Simulate a write',
    'Read A before and after simulating set(42). A simulation should leave the value unchanged.',
    /^(simulation|state)\./,
  ],
  [
    'Apply two writes',
    'Apply set(42) and add(8) on A. Read the stored value after each operation.',
    /^apply\./,
  ],
  ['Compare workers', 'Read both workers. Only A should reflect the two writes.', /^isolation\./],
  [
    'Reset worker A',
    'Replace A and deploy the same contract. Check the initial value and the previous receipt lookup.',
    /^(reset\.|teardown\.worker_a$)/,
  ],
  [
    'Check isolation',
    'Test Protocol 28 rejection, outbound traffic restrictions, read-only relay access and public absence.',
    /^(artifact|egress|routing)\./,
  ],
  [
    'Clean up',
    'Check worker and network removal, including cleanup after an intentionally failed startup.',
    /^teardown\./,
  ],
] as const;

function stepFor(id: string) {
  return sequence.findIndex(([, , pattern]) => pattern.test(id));
}

function box(className: string) {
  const el = create('div');
  el.className = className;
  return el;
}

function action(label: string, fn: () => void, primary = false) {
  const button = create('button', label);
  button.onclick = fn;
  if (primary) button.className = 'primary';
  return button;
}

function inspectStep(index: number, run: StageRun | null) {
  const detail = box('stage-detail');
  const [name, purpose] = sequence[index];
  detail.append(create('strong', 'STEP 0' + (index + 1)), create('h2', name), create('p', purpose));
  const checks = run?.checks.filter((check) => stepFor(check.id) === index) ?? [];
  const metrics = box('stage-metrics');
  for (const check of checks) {
    for (const [label, value] of Object.entries(check.readings)) {
      const metric = box('stage-value');
      metric.append(create('span', label), create('code', value));
      metrics.append(metric);
    }
  }
  if (metrics.childElementCount) detail.append(metrics);
  detail.append(create('h3', 'Checks'));
  for (const check of checks) {
    const entry = box('stage-check');
    const mark = create('b', check.pass ? '✓' : '×');
    mark.setAttribute('aria-label', check.pass ? 'Passed' : 'Failed');
    mark.className = check.pass ? 'pass' : 'fail';
    entry.append(mark, create('span', check.description));
    detail.append(entry);
  }
  if (!checks.length) {
    const stopped = run?.status === 'fail' && run.phase === index;
    detail.append(
      create(
        'p',
        stopped
          ? 'The test stopped before these checks completed.'
          : run?.status === 'running'
            ? 'Waiting for results…'
            : 'No results recorded for this step.',
      ),
    );
  }
  const receipts = run?.receipts.filter(
    (r) => (r.worker === 'A-reset' ? 6 : r.action.startsWith('apply') ? 4 : 2) === index,
  );
  if (receipts?.length) {
    detail.append(create('h3', 'Private receipts'));
    for (const receipt of receipts) {
      detail.append(
        create('p', 'Worker ' + receipt.worker + ' · ' + receipt.action),
        create('code', receipt.hash),
      );
    }
  }
  return detail;
}

export function stage1() {
  const area = box('stage');
  const summary = box('stage-summary');
  const info = box('stage-info');
  info.setAttribute('role', 'status');
  info.append(create('p', 'Reading local results…'));
  const actions = box('actions');
  summary.append(info, actions);
  const notice = box('stage-notice');
  const body = box('stage-body');
  const list = box('stage-sequence');
  const inspector = box('stage-inspector');
  const logs = testConsole();
  const column = box('stage-column');
  column.append(inspector, logs.element);
  body.append(list, column);
  area.append(summary, notice, body);

  let selected = 0;
  let follow = true;
  let run: StageRun | null = null;
  let timer: number | undefined;
  let busy = false;

  function select(index: number) {
    follow = false;
    selected = index;
    renderSelection();
  }

  const steps = sequence.map(([name], i) => {
    const row = action('', () => select(i));
    row.append(create('code', '0' + (i + 1)), create('span', name), create('small'));
    list.append(row);
    return row;
  });

  function renderSelection() {
    steps.forEach((row, index) => row.setAttribute('aria-pressed', String(index === selected)));
    const active = steps[selected];
    if (list.scrollWidth > list.clientWidth) {
      list.scrollLeft = active.offsetLeft - (list.clientWidth - active.offsetWidth) / 2;
    }
    const controls = box('actions');
    const back = action('Previous', () => select(selected - 1));
    const next = action('Next step', () => select(selected + 1));
    back.disabled = selected === 0;
    next.disabled = selected === steps.length - 1;
    controls.append(back, next);
    if (!follow && run?.status === 'running')
      controls.append(
        action('Follow live', () => {
          follow = true;
          selected = run!.phase;
          renderSelection();
        }),
      );
    inspector.replaceChildren(inspectStep(selected, run), controls);
  }

  function display(snapshot: StageSnapshot, historical = false) {
    run = historical ? snapshot.lastPassed! : snapshot.run;
    logs.update(run);
    const running = run?.status === 'running';
    const passed = run?.checks.filter((check) => check.pass).length ?? 0;
    const title = create(
      'h2',
      run ? { running: 'Running', pass: 'Passed', fail: 'Failed' }[run.status] : 'Ready for testing',
    );
    title.className = run?.status ?? '';
    if (run)
      title.append(
        create(
          'span',
          run.status === 'pass'
            ? passed + ' / ' + run.checks.length + ' checks passed'
            : run.checks.length === passed
              ? passed + ' checks passed' + (run.status === 'fail' ? ' before stopping' : ' so far')
              : passed + ' passed · ' + (run.checks.length - passed) + ' failed checks',
        ),
      );
    info.replaceChildren(
      title,
      create(
        'p',
        run
          ? (running ? 'Live' : historical ? 'Previous success' : 'Recorded') +
              ' · ' +
              new Date(run.finishedAt ?? run.startedAt).toLocaleString() +
              ' · ' +
              run.runId
          : 'No test has been recorded on this machine.',
      ),
    );
    actions.replaceChildren();
    if (historical) {
      actions.append(
        action('Back to latest', () => {
          follow = true;
          void load();
        }),
      );
    } else if (!running) {
      if (snapshot.lastPassed)
        actions.append(
          action('Review last pass', () => {
            selected = 0;
            display(snapshot, true);
          }),
        );
      actions.append(action('Refresh', () => void load()));
      if (snapshot.enabled) actions.append(action(run ? 'Run again' : 'Run Stage 1', confirmRun, true));
    }
    notice.replaceChildren();
    if (run?.message) notice.append(create('p', run.message));
    if (historical)
      notice.append(create('p', 'Recorded evidence from an earlier test. The latest run failed.'));
    if (!snapshot.enabled && !historical) {
      const hint = create('p', 'Read-only view. Start the local test server with ');
      hint.append(
        create('code', 'npm run dev:stage1'),
        ' or run ',
        create('code', 'npm run checkpoint1'),
        ' and refresh.',
      );
      notice.append(hint);
    }
    if (run && follow && (running || run.status === 'fail')) selected = run.phase;
    const failed = run?.checks.find((check) => !check.pass);
    if (follow && failed) selected = Math.max(0, stepFor(failed.id));
    steps.forEach((row, index) => {
      const checks = run?.checks.filter((c) => stepFor(c.id) === index) ?? [];
      const stopped = run?.status === 'fail' && run.phase === index && !run.checks.some((c) => !c.pass);
      const failed = stopped || checks.some((c) => !c.pass);
      const active = running && run!.phase === index;
      const state = failed ? 'fail' : active ? 'running' : checks.length ? 'pass' : '';
      const label = row.querySelector('small')!;
      label.className = state;
      label.textContent = stopped
        ? 'Stopped'
        : failed
          ? 'Failed'
          : active
            ? 'Live'
            : checks.length
              ? '✓ ' + checks.length
              : '—';
    });
    renderSelection();
  }

  function confirmRun() {
    openPanel(
      'Run Stage 1?',
      'This runs the fixed Statebox test on disposable Docker workers. It uses public testnet reads only and replaces the latest local report.',
    );
    panel.append(
      create(
        'p',
        'Your workspace and uploaded contracts are excluded. Keep the test server running through cleanup.',
      ),
    );
    const controls = create('footer');
    controls.append(
      action('Cancel', () => panel.close()),
      action(
        'Start test',
        () => {
          panel.close();
          follow = true;
          selected = 0;
          void load(true);
        },
        true,
      ),
    );
    panel.append(controls);
  }

  async function load(start = false) {
    if (busy || !area.isConnected) return;
    busy = true;
    clearTimeout(timer);
    try {
      if (start) {
        display({ enabled: true, run: null });
        actions.replaceChildren();
        info.replaceChildren(create('h2', 'Starting test…'));
        const response = await fetch('/api/stage1', {
          method: 'POST',
          headers: { 'X-SoroBox-Action': 'checkpoint1' },
        });
        if (!response.ok && response.status !== 409) throw Error();
      }
      const response = await fetch('/api/stage1', { cache: 'no-store' });
      if (!response.ok) throw Error();
      const snapshot: StageSnapshot = await response.json();
      if (!area.isConnected) return;
      display(snapshot);
      if (snapshot.run?.status === 'running') timer = window.setTimeout(load, 1000);
    } catch {
      info.replaceChildren(create('h2', 'Test status unavailable'));
      notice.replaceChildren(create('p', 'Check the local server terminal, then refresh to reconnect.'));
      actions.replaceChildren(action('Refresh', () => void load()));
    } finally {
      busy = false;
    }
  }

  logs.update(null);
  queueMicrotask(() => void load());
  return area;
}
