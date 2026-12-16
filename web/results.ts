import { create, openPanel, option, panel } from './ui';
import { storageKey } from './storage';

type Result = { name: string; time: string; createdAt?: string; steps: string[] };
const key = storageKey('previews');
export const previews = (): Result[] => JSON.parse(localStorage.getItem(key) || '[]');

export function recordResult(result: Result) {
  result.createdAt = new Date().toISOString();
  localStorage.setItem(key, JSON.stringify([result, ...previews()].slice(0, 50)));
}

export function showResult(result: Result, go: (id: number) => void) {
  openPanel(result.name, 'Local calculation · ' + result.time + ' · No worker or transaction');
  for (const step of result.steps) panel.append(create('code', step));
  option('Run history', () => go(11));
}
