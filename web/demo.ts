// Browser-only records. These are intentionally separate from CLI evidence and
// saved scenario definitions so the walkthrough can be restarted independently.
export type Sandbox = 'A' | 'B';
export type DemoEvent = {
  id: string;
  title: string;
  target: string;
  time: string;
  status: 'Passed' | 'Pending' | 'Failed';
  fields: Record<string, string>;
};
interface DemoState {
  selected: Sandbox;
  workers: Record<Sandbox, { running: boolean; generation: number }>;
  signer: string;
  pending?: string;
  reflectorInstalled: boolean;
  capture?: string;
  cleaned: boolean;
  deployments: Record<string, string>;
  balances: Record<string, string>;
  variables: Record<string, string>;
  events: DemoEvent[];
}
const key = 'sorobox.demo.v1';
function initial(): DemoState {
  return {
    selected: 'A',
    workers: { A: { running: true, generation: 1 }, B: { running: false, generation: 0 } },
    signer: '',
    reflectorInstalled: false,
    cleaned: false,
    deployments: {},
    balances: {},
    variables: {},
    events: [],
  };
}
export const demo: DemoState = JSON.parse(localStorage.getItem(key) ?? 'null') ?? initial();
export const sandbox = (id = demo.selected) => 'Private sandbox ' + id;
export const worker = (id = demo.selected) => {
  const current = demo.workers[id];
  if (!current.running) return 'Stopped';
  return current.generation === 1 && id === 'A'
    ? 'worker-a-20261213'
    : 'demo-' + id.toLowerCase() + '-' + current.generation;
};
export const saveDemo = () => localStorage.setItem(key, JSON.stringify(demo));
export const stateKey = (id = demo.selected) => (id === 'A' ? 'sorobox.statebox' : 'sorobox.statebox.B');

export function resetDemo() {
  delete demo.pending;
  delete demo.capture;
  Object.assign(demo, initial());
  for (const id of ['A', 'B'] as const) sessionStorage.removeItem(stateKey(id));
  sessionStorage.removeItem('sorobox.retained');
  localStorage.removeItem(key);
}

export function setRuntime(id: Sandbox, running: boolean) {
  const current = demo.workers[id];
  current.running = running;
  if (running) current.generation++;
  sessionStorage.removeItem(stateKey(id));
  for (const key of Object.keys(demo.deployments)) if (key.startsWith(id + ':')) delete demo.deployments[key];
  for (const key of Object.keys(demo.balances)) if (key.startsWith(id + ':')) delete demo.balances[key];
  saveDemo();
}

export function record(
  title: string,
  fields: DemoEvent['fields'],
  target = sandbox(),
  status: DemoEvent['status'] = 'Passed',
) {
  const event: DemoEvent = {
    id: 'mock-' + crypto.randomUUID().slice(0, 8),
    title,
    target,
    time: new Date().toISOString(),
    status,
    fields,
  };
  demo.events.unshift(event);
  // Retain the pending submission even during a long demo.
  demo.events = demo.events.filter((item, i) => i < 50 || item.id === demo.pending);
  saveDemo();
  return event;
}
