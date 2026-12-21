import type { ManualInputs, StageRun, StageSnapshot } from '../src/core/stage1-types';
import { create, form, openPanel, panel } from './ui';
import { testConsole } from './stage1-console';
import { localApiOrigin } from './local-api';
import './stage1.css';

const defaults: ManualInputs = { setValue: '42', addValue: '8' };

function total({ setValue, addValue }: ManualInputs) {
  return BigInt(setValue) + BigInt(addValue);
}

interface Step {
  name: string;
  pattern: RegExp;
  purpose: string;
  expected: (inputs: ManualInputs) => string;
}

// The CLI emits phases 1–8 after checking the runtime and fixtures.
const sequence: Step[] = [
  {
    name: 'Preflight',
    pattern: /^(runtime|fixture)\./,
    purpose:
      'Check that your machine has the right tools and both versions of the Statebox contract before starting any workers.',
    expected: () =>
      'Node, the Stellar SDK and Soroban Fork match the required versions. The two contracts target Protocol 25 and Protocol 28.',
  },
  {
    name: 'Start workers',
    pattern: /^(worker\.(?![ab]\.deploy)|routing\.no_host)/,
    purpose:
      'Start two private test environments called workers. You’ll change the number on A and use B as a comparison.',
    expected: () =>
      'Both workers report Protocol 25. Each has its own Docker container, network and relay for reading testnet data.',
  },
  {
    name: 'Deploy Statebox',
    pattern: /^worker\.[ab]\.deploy/,
    purpose:
      'Install the same Statebox contract on both workers. Each copy stores one number, starting at 0.',
    expected: () =>
      'Each worker returns two private receipts. One confirms the upload and the other confirms deployment.',
  },
  {
    name: 'Simulate a write',
    pattern: /^(simulation|state)\./,
    purpose:
      'Try changing the number on A without saving the change. Read it before and after the simulation to check that it stayed the same.',
    expected: ({ setValue }) => `Worker A should read 0 both before and after simulating set(${setValue}).`,
  },
  {
    name: 'Apply two writes',
    pattern: /^apply\./,
    purpose:
      'Save a new number on A, then add to it. Reading after each change shows whether the second call used the number saved by the first.',
    expected: (inputs) =>
      `After set(${inputs.setValue}), A should read ${inputs.setValue}. After add(${inputs.addValue}), it should read ${total(inputs)} (${inputs.setValue} + ${inputs.addValue}).`,
  },
  {
    name: 'Compare workers',
    pattern: /^isolation\./,
    purpose: 'Read both copies of Statebox to check whether changes on A affected B.',
    expected: (inputs) =>
      `Worker A should read ${total(inputs)}. Worker B should still read 0 because you only changed A.`,
  },
  {
    name: 'Reset worker A',
    pattern: /^(reset\.|teardown\.worker_a$)/,
    purpose:
      'Replace A with a fresh worker and deploy Statebox again. Look up the earlier write to check that the old history is gone.',
    expected: (inputs) =>
      `A should return to 0 from ${total(inputs)}. The contract ID should match, and the new worker should find no receipt for set(${inputs.setValue}).`,
  },
  {
    name: 'Check isolation',
    pattern: /^(artifact|egress|routing)\./,
    purpose:
      'Try an incompatible contract and blocked network requests. Check public testnet for the private deployment and write.',
    expected: () =>
      'SoroBox should reject Protocol 28, block direct internet access and deny writes through the relay. The public lookup should find neither the contract nor the write.',
  },
  {
    name: 'Clean up',
    pattern: /^teardown\./,
    purpose:
      'Remove the test environments. Then deliberately fail one startup to check that cleanup also works when something goes wrong.',
    expected: () =>
      'The startup failure is intentional. Cleanup should pass with no test containers or networks left behind.',
  },
];

function stepFor(id: string) {
  return sequence.findIndex(({ pattern }) => pattern.test(id));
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
  const step = sequence[index];
  detail.append(create('strong', 'STEP 0' + (index + 1)), create('h2', step.name), create('p', step.purpose));
  const expectation = box('stage-expected');
  expectation.append(create('b', 'What to expect'), create('p', step.expected(run?.manual ?? defaults)));
  detail.append(expectation);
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

  const steps = sequence.map(({ name }, i) => {
    const row = action('', () => select(i));
    row.append(create('code', '0' + (i + 1)), create('span', name), create('small'));
    list.append(row);
    return row;
  });

  function renderSelection() {
    steps.forEach((row, index) => row.setAttribute('aria-pressed', String(index === selected)));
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
          : localApiOrigin ? 'No test has been recorded on this machine.' : 'Preview the isolation checks below.',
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
      } else if (localApiOrigin) actions.append(action('Refresh', () => void load()));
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
          'Run 0' + (pending + 1) + ' · ' + sequence[pending].name,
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
        create('code', 'set(' + setValue + ') → add(' + addValue + ')'),
        ' · Expected after writes · A = ' + total(run.manual) + ', B = 0',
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
        ' and open Statebox tests from the local demo library.',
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
      { 'Set value': defaults.setValue, 'Add amount': defaults.addValue },
      ([set, add]) => {
        if (!valid([set, add])) return 'Use positive whole numbers without leading zeros.';
        if (BigInt(set) + BigInt(add) >= 2n ** 64n) return 'The total must be at most 18446744073709551615.';
        void load('manual', { 'X-SoroBox-Set': set, 'X-SoroBox-Add': add });
      },
      'Statebox stores one test number, starting at 0. No XLM or real money moves.',
    );
    const inputs = [...panel.querySelectorAll('input')];
    const preview = create('p');
    preview.className = 'manual-preview';
    preview.setAttribute('aria-live', 'polite');
    const guide = create('details');
    guide.className = 'manual-guide';
    const list = create('ol');
    guide.append(create('summary', 'How the 9 steps work'), list);
    const examples = sequence.map((step) => {
      const item = create('li');
      const example = create('p');
      item.append(create('b', step.name), create('p', step.purpose), example);
      list.append(item);
      return example;
    });
    function update() {
      const values = inputs.map((el) => el.value.trim());
      const operands = { setValue: values[0], addValue: values[1] };
      const ready = valid(values) && total(operands) < 2n ** 64n;
      preview.textContent = ready
        ? `Expected on A · 0 → ${operands.setValue} → ${total(operands)} → 0 (reset)`
        : 'Enter two positive whole numbers with a total below 2⁶⁴.';
      examples.forEach((example, i) => {
        example.textContent = ready ? sequence[i].expected(operands) : '';
      });
    }
    const hints = ['Replaces the number stored on worker A.', 'Increases the stored number by this amount.'];
    inputs.forEach((input, i) => {
      const hint = create('p', hints[i]);
      hint.id = 'manual-hint-' + i;
      hint.className = 'manual-hint';
      input.setAttribute('aria-describedby', hint.id);
      input.closest('label')!.after(hint);
      input.inputMode = 'numeric';
      input.maxLength = 20;
      input.oninput = update;
    });
    update();
    const submit = panel.querySelector('form button')!;
    submit.textContent = 'Create manual run';
    submit.before(
      preview,
      guide,
      create(
        'p',
        'Run each step on private Docker workers. Testnet access is read-only. A pass or failure replaces your last report. Keep the server running for cleanup after a 15-minute pause.',
      ),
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
    if (!localApiOrigin) {
      display({ enabled: false, run: null });
      return;
    }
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
