import { storageKey } from './storage';
import { create, form, openPanel, option, panel } from './ui';
import { recordResult, showResult } from './results';

const operations = {
  'statebox.get': 'Read current value',
  'statebox.set': 'Set value',
  'statebox.add': 'Add to value',
  'simulate.set': 'Preview a write',
  'assert.eq': 'Assert current value',
  'oracle.put': 'Set price in 10⁻⁷ USD',
  'consumer.eligible': 'Check minimum price in 10⁻⁷ USD',
  'expect.rejection': 'Assert quote rejected',
};
type Operation = keyof typeof operations;
type Step = { operation: Operation; argument?: string };
type Scenario = { id: string; name: string; steps: Step[] };
type Go = (id: number) => void;
const key = storageKey('scenarios');
const max = 2n ** 64n - 1n;
export const scenarios = (): Scenario[] => JSON.parse(localStorage.getItem(key) ?? '[]');

function persist(scenario: Scenario, remove = false) {
  const others = scenarios().filter((s) => s.id !== scenario.id);
  localStorage.setItem(key, JSON.stringify(remove ? others : [scenario, ...others]));
}

function label(step: Step) {
  return step.operation + '(' + (step.argument ?? '') + ')';
}

// A deterministic browser exercise. Results never contain receipts or network hashes.
function evaluateSteps(steps: Step[]) {
  let state = 0n;
  let price: bigint | undefined;
  let eligible: boolean | undefined;
  const trace: string[] = [];
  for (const step of steps) {
    const input = BigInt(step.argument ?? 0);
    let result = '';
    switch (step.operation) {
      case 'statebox.set':
        state = input;
        break;
      case 'statebox.add':
        if (state + input > max) result = 'FAIL · u64 overflow';
        else state += input;
        break;
      case 'statebox.get':
        break;
      case 'simulate.set':
        result = 'Preview only · state remains ' + state;
        break;
      case 'assert.eq':
        result = state === input ? 'PASS' : 'FAIL · received ' + state;
        break;
      case 'oracle.put':
        price = input;
        eligible = undefined;
        result = 'Price updated';
        break;
      case 'consumer.eligible':
        eligible = price !== undefined && price >= input;
        result = String(eligible);
        break;
      case 'expect.rejection':
        result = eligible === false ? 'PASS' : 'FAIL · expected false, received ' + (eligible ?? 'no result');
        break;
    }
    trace.push(label(step) + ' → ' + (result || 'u64 ' + state));
    if (result.startsWith('FAIL')) break;
  }
  if (trace.length < steps.length) trace.push(steps.length - trace.length + ' later steps skipped');
  return trace;
}

export function newScenario(go: Go) {
  form(
    'New scenario',
    { Name: '' },
    ([name]) => {
      const scenario = { id: crypto.randomUUID(), name, steps: [] };
      persist(scenario);
      queueMicrotask(() => editScenario(scenario, go));
    },
    'Create an ordered set of local calculations. Every run starts with fresh values.',
  );
}

export function forkShock(go: Go, operation?: Operation) {
  const retained = Number(sessionStorage.getItem('sorobox.retained') ?? 70);
  const scenario: Scenario = {
    id: crypto.randomUUID(),
    name: 'Oracle price shock · local copy',
    steps: [
      { operation: 'oracle.put', argument: '2500000' },
      { operation: 'oracle.put', argument: String(retained * 25000) },
      { operation: 'consumer.eligible', argument: '2000000' },
      { operation: 'expect.rejection' },
    ],
  };
  addStep(scenario, go, operation, 2);
}

export function addStep(scenario: Scenario, go: Go, operation?: Operation, index = scenario.steps.length) {
  if (!operation) {
    openPanel('Add step', 'Choose a local operation.');
    for (const op of Object.keys(operations) as Operation[])
      option(op, () => addStep(scenario, go, op, index), operations[op]);
    option('Cancel', () => editScenario(scenario, go));
    return;
  }
  const insert = (argument?: string) => {
    scenario.steps.splice(index, 0, { operation, argument });
    persist(scenario);
    queueMicrotask(() => editScenario(scenario, go));
  };
  if (operation === 'statebox.get' || operation === 'expect.rejection') return insert();
  form(operation, { [operations[operation]]: '' }, ([argument]) => {
    if (!/^\d+$/.test(argument) || BigInt(argument) > max) return 'Enter an unsigned 64-bit integer.';
    insert(argument);
  });
}

export function editScenario(scenario: Scenario, go: Go) {
  const refresh = () => {
    persist(scenario);
    editScenario(scenario, go);
  };
  openPanel(scenario.name, 'Local calculation · Select a step to reorder or remove it.');
  for (const [i, step] of scenario.steps.entries()) {
    option(i + 1 + ' · ' + label(step), () => {
      openPanel(label(step));
      for (const delta of [-1, 1]) {
        const j = i + delta;
        if (!scenario.steps[j]) continue;
        option(delta < 0 ? 'Move up' : 'Move down', () => {
          [scenario.steps[i], scenario.steps[j]] = [scenario.steps[j], scenario.steps[i]];
          refresh();
        });
      }
      option('Remove step', () => {
        scenario.steps.splice(i, 1);
        refresh();
      });
      option('Cancel', () => editScenario(scenario, go));
    });
  }
  option('Add step', () => addStep(scenario, go));
  if (scenario.steps.length)
    option(
      'Run scenario',
      () => {
        const result = {
          name: scenario.name,
          time: new Date().toLocaleString(),
          steps: evaluateSteps(scenario.steps),
        };
        recordResult(result);
        showResult(result, go);
      },
      'Local calculation',
    );
  panel.append(create('hr'));
  option('Save and close', () => {
    persist(scenario);
    go(30);
  });
  option('Delete scenario', () => {
    openPanel(
      'Delete ' + scenario.name + '?',
      'This removes the local scenario. Saved results are retained.',
    );
    option('Delete', () => {
      persist(scenario, true);
      go(30);
    });
    option('Cancel', () => editScenario(scenario, go));
  });
}
