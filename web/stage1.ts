import type { StageRun, StageSnapshot } from '../src/core/stage1-types';
import { create, form, openPanel, panel } from './ui';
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
  const description = purpose
    .replace('set(42)', 'set(' + (run?.manual?.setValue ?? 42) + ')')
    .replace('add(8)', 'add(' + (run?.manual?.addValue ?? 8) + ')');
  detail.append(create('strong', 'STEP 0' + (index + 1)), create('h2', name), create('p', description));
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
          : run?.nextPhase !== undefined
            ? index === run.nextPhase
              ? 'Ready to run. Use the highlighted button above.'
              : 'This step has not run yet.'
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
  let request = 0;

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
    const next = action(run?.manual ? 'View next' : 'Next step', () => select(selected + 1));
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
    const pending = run?.nextPhase;
    const passed = run?.checks.filter((check) => check.pass).length ?? 0;
    const title = create(
      'h2',
      run
        ? {
            running: pending === 0 ? 'Ready' : pending !== undefined ? 'Paused' : 'Running',
            pass: 'Passed',
            fail: 'Failed',
            stopped: 'Stopped',
          }[run.status]
        : 'Ready for testing',
    );
    title.className = run?.status ?? '';
    if (run)
      title.append(
        create(
          'span',
          run.status === 'pass'
            ? passed + ' / ' + run.checks.length + ' checks passed'
            : run.checks.length === passed
              ? passed + ' checks passed' + (!running ? ' before stopping' : ' so far')
              : passed + ' passed · ' + (run.checks.length - passed) + ' failed checks',
        ),
      );
    info.replaceChildren(
      title,
      create(
        'p',
        run
          ? (run.manual ? 'Manual' : running ? 'Live' : historical ? 'Previous success' : 'Recorded') +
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
      if (run?.status === 'stopped' && snapshot.enabled) {
        const id = run.runId;
        actions.append(action('Close results', () => void load('dismiss', { 'X-SoroBox-Run': id })));
      } else actions.append(action('Refresh', () => void load()));
      if (snapshot.enabled)
        actions.append(
          action(run?.manual ? 'Run automatically' : run ? 'Run again' : 'Run Stage 1', confirmRun),
          action('New manual run', newManual, true),
        );
    } else if (pending !== undefined && run) {
      const headers = { 'X-SoroBox-Run': run.runId, 'X-SoroBox-Phase': String(pending) };
      actions.append(
        action('Stop & clean up', () => void load('stop', headers)),
        action(
          'Run 0' + (pending + 1) + ' · ' + sequence[pending][0],
          () => void load('advance', headers),
          true,
        ),
      );
    }
    notice.replaceChildren();
    if (run?.manual) {
      const { setValue, addValue } = run.manual;
      const plan = create('p');
      plan.append(
        create('code', 'set(' + setValue + ') + add(' + addValue + ')'),
        ' · Expected after writes · A = ' + (BigInt(setValue) + BigInt(addValue)) + ', B = 0',
      );
      if (run.expiresAt) plan.append(' · Auto-stop at ' + new Date(run.expiresAt).toLocaleTimeString());
      notice.append(plan);
    }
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
    if (run && follow && (running || run.manual || run.status === 'fail')) selected = run.phase;
    const failed = run?.checks.find((check) => !check.pass);
    if (follow && failed) selected = Math.max(0, stepFor(failed.id));
    steps.forEach((row, index) => {
      const checks = run?.checks.filter((c) => stepFor(c.id) === index) ?? [];
      const stopped = run?.status === 'fail' && run.phase === index && !run.checks.some((c) => !c.pass);
      const failed = stopped || checks.some((c) => !c.pass);
      const active = running && pending === undefined && run!.phase === index;
      const state = failed ? 'fail' : active || pending === index ? 'running' : checks.length ? 'pass' : '';
      const label = row.querySelector('small')!;
      label.className = state;
      label.textContent =
        pending === index
          ? 'Next'
          : stopped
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

  function newManual() {
    const valid = (values: string[]) => values.every((value) => /^[1-9]\d{0,19}$/.test(value));
    form(
      'New manual run',
      { 'Set value': '42', 'Add amount': '8' },
      ([set, add]) => {
        if (!valid([set, add])) return 'Use positive whole numbers without leading zeros.';
        if (BigInt(set) + BigInt(add) >= 2n ** 64n) return 'The total must be at most 18446744073709551615.';
        void load('manual', { 'X-SoroBox-Set': set, 'X-SoroBox-Add': add });
      },
      'Start with zero checks. You run each step on fresh, private Docker workers. Public testnet access is read-only. A pass or failure replaces your latest local report.',
    );
    const inputs = [...panel.querySelectorAll('input')];
    const preview = create('p');
    preview.className = 'manual-preview';
    preview.setAttribute('aria-live', 'polite');
    function update() {
      const values = inputs.map((el) => el.value.trim());
      preview.textContent =
        valid(values) && BigInt(values[0]) + BigInt(values[1]) < 2n ** 64n
          ? 'Expected on A  ·  0 → ' +
            values[0] +
            ' → ' +
            (BigInt(values[0]) + BigInt(values[1])) +
            ' → 0 after reset'
          : 'Enter two positive values with a total below 2⁶⁴.';
    }
    for (const input of inputs) {
      input.inputMode = 'numeric';
      input.maxLength = 20;
      input.oninput = update;
    }
    update();
    const submit = panel.querySelector('form button')!;
    submit.textContent = 'Create manual run';
    submit.before(
      preview,
      create('p', 'Keep the server running. Each pause expires after 15 minutes and triggers cleanup.'),
    );
  }

  function confirmRun() {
    openPanel(
      'Run Stage 1?',
      'This runs all nine steps with set(42) and add(8) on disposable Docker workers. It uses public testnet reads only and replaces the latest local report.',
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
          void load('checkpoint1');
        },
        true,
      ),
    );
    panel.append(controls);
  }

  async function load(
    command?: 'checkpoint1' | 'manual' | 'advance' | 'stop' | 'dismiss',
    headers: Record<string, string> = {},
  ) {
    if (!area.isConnected) return;
    const token = ++request;
    clearTimeout(timer);
    try {
      let conflict = false;
      if (command) {
        follow = true;
        if (command === 'checkpoint1' || command === 'manual' || command === 'dismiss') {
          selected = 0;
          display({ enabled: true, run: null });
        }
        actions.replaceChildren();
        info.replaceChildren(
          create(
            'h2',
            command === 'dismiss'
              ? 'Loading results…'
              : command === 'stop'
                ? 'Cleaning up…'
                : command === 'advance'
                  ? 'Running step…'
                  : 'Starting test…',
          ),
        );
        const response = await fetch('/api/stage1', {
          method: 'POST',
          headers: { 'X-SoroBox-Action': command, ...headers },
        });
        conflict = response.status === 409;
        if (!response.ok && !conflict) throw Error();
      }
      const response = await fetch('/api/stage1', { cache: 'no-store' });
      if (!response.ok) throw Error();
      const snapshot: StageSnapshot = await response.json();
      if (!area.isConnected || token !== request) return;
      const paused = snapshot.run?.nextPhase !== undefined;
      if (command || !paused || JSON.stringify(snapshot.run) !== JSON.stringify(run)) display(snapshot);
      if (conflict) notice.append(create('p', 'The run changed. Showing the latest step.'));
      if (snapshot.run?.status === 'running') timer = window.setTimeout(load, paused ? 4000 : 1000);
    } catch {
      if (token !== request) return;
      run = null;
      info.replaceChildren(create('h2', 'Test status unavailable'));
      notice.replaceChildren(create('p', 'Check the local server terminal, then refresh to reconnect.'));
      actions.replaceChildren(action('Refresh', () => void load()));
    }
  }

  logs.update(null);
  queueMicrotask(() => void load());
  return area;
}
