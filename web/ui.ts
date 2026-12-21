import { localApiOrigin } from './local-api';

export const app = document.querySelector<HTMLElement>('#app')!;
export const panel = document.querySelector<HTMLDialogElement>('#panel')!;
export const all = (selector: string, root: ParentNode = app) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
export const layer = (name: string) => app.querySelector<HTMLElement>('[data-layer="' + name + '"]');
export const labels = (label: string, root: ParentNode = app) =>
  all('span', root).filter((s) => s.textContent === label);
export const values = (node: HTMLElement) => all('span', node).map((el) => el.textContent);
export type Action = () => void;

export function bind(element: HTMLElement | null | undefined, action: Action, name?: string) {
  if (!element) return;
  element.setAttribute('role', 'button');
  element.tabIndex = 0;
  if (name) {
    element.setAttribute('aria-label', name);
    element.title = name;
  }
  element.onclick = (event) => {
    event.stopPropagation();
    action();
  };
  element.onkeydown = (event) => {
    if (event.target === element && ['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      element.click();
    }
  };
}

export function create<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

let timer: number;
export function notify(message: string) {
  const toast = document.querySelector('output')!;
  toast.textContent = message;
  clearTimeout(timer);
  timer = window.setTimeout(() => (toast.textContent = ''), 4000);
}

export function copyButton(source: HTMLElement, label = 'Copy') {
  const button = create('button', label);
  button.type = 'button';
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(source.textContent!);
      button.textContent = 'Copied';
      setTimeout(() => (button.textContent = label), 1600);
    } catch {
      const range = document.createRange();
      range.selectNodeContents(source);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
      notify('Command selected. Copy it with Ctrl or ⌘ C.');
    }
  };
  return button;
}

export function openPanel(title: string, description?: string) {
  panel.classList.remove('design-map', 'playground-detail', 'file-window', 'maximized');
  panel.style.removeProperty('width');
  panel.style.removeProperty('height');
  const bar = create('header');
  bar.className = 'window-bar';
  const heading = create('h2', title);
  const expand = create('button');
  expand.className = 'window-size';
  function labelSize() {
    const label = panel.classList.contains('maximized') ? 'Restore window' : 'Maximize window';
    expand.title = label;
    expand.setAttribute('aria-label', label);
  }
  labelSize();
  expand.onclick = () => {
    panel.classList.toggle('maximized');
    labelSize();
  };
  bar.ondblclick = (event) => {
    if (!(event.target as Element).closest('button')) expand.click();
  };
  const close = create('button', '×');
  close.setAttribute('aria-label', 'Close');
  close.title = 'Close (Esc)';
  close.onclick = () => panel.close();
  bar.append(heading, expand, close);
  panel.replaceChildren(bar);
  panel.setAttribute('aria-label', title);
  if (description) panel.append(create('p', description));
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
}
// Resizing a centered dialog can release the pointer beyond its new edge.
// Only dismiss gestures that both start and end on the backdrop.
function onBackdrop(event: MouseEvent) {
  if (event.target !== panel) return false;
  const { left, right, top, bottom } = panel.getBoundingClientRect();
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
}
let backdropPress = false;
panel.onpointerdown = (event) => {
  backdropPress = onBackdrop(event);
};
panel.onclick = (event) => {
  if (backdropPress && onBackdrop(event)) panel.close();
  backdropPress = false;
};

export function option(text: string, action: Action, detail = '') {
  const button = create('button', text);
  if (detail) button.append(create('small', detail));
  button.onclick = () => {
    panel.close();
    action();
  };
  panel.append(button);
  return button;
}

export function form(
  title: string,
  fields: Record<string, string>,
  save: (values: string[]) => string | void,
  description?: string,
) {
  openPanel(title, description);
  const form = create('form');
  const inputs = Object.entries(fields).map(([name, value]) => {
    const label = create('label', name);
    const input = create('input');
    input.required = true;
    input.maxLength = 100;
    input.value = value;
    input.autocomplete = 'off';
    label.append(input);
    form.append(label);
    return input;
  });
  const error = create('p');
  error.setAttribute('role', 'alert');
  form.append(error, create('button', 'Save'));
  form.onsubmit = (event) => {
    event.preventDefault();
    const data = inputs.map((input) => input.value.trim());
    if (data.some((v) => !v || /S[A-Z2-7]{55}/.test(v))) {
      error.textContent = 'Enter a value for each field. Never enter private keys.';
      return;
    }
    const problem = save(data);
    if (problem) error.textContent = problem;
    else panel.close();
  };
  panel.append(form);
  inputs[0].focus();
}

export async function showReport() {
  if (!localApiOrigin) {
    openPanel('Checkpoint 1', 'Run npm run checkpoint1 in a prepared checkout to generate a local report.');
    return;
  }
  openPanel('Checkpoint 1', 'Reading local CLI evidence…');
  try {
    const response = await fetch('/api/checkpoint');
    if (!response.ok) throw Error();
    const report = await response.json();
    if (!panel.open || panel.getAttribute('aria-label') !== 'Checkpoint 1') return;
    const passed = report.checks.filter((check: { pass: boolean }) => check.pass).length;
    openPanel('Checkpoint 1 · ' + report.disposition, report.runId + ' · ' + report.finishedAt);
    panel.append(create('h3', passed + ' / ' + report.checks.length + ' checks passed'));
    for (const check of report.checks)
      panel.append(create('div', (check.pass ? '✓ ' : '✗ ') + check.description));
    panel.append(create('h3', 'Private worker receipts'));
    for (const hash of report.hashes) panel.append(create('code', hash));
  } catch {
    if (panel.getAttribute('aria-label') === 'Checkpoint 1')
      openPanel(
        'Checkpoint 1',
        'No report found. Run npm run checkpoint1, then open this view through npm run dev or npm run preview.',
      );
  }
}
