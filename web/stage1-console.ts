import { create, notify } from './ui';
import type { StageRun } from '../src/core/stage1-types';

export function testConsole() {
  const element = create('section');
  element.className = 'test-console';
  const tools = create('div');
  const heading = create('h3', 'Test logs');
  const issues = create('button', 'Issues only');
  const copy = create('button', 'Copy logs');
  tools.append(heading, issues, copy);
  const output = create('div');
  output.setAttribute('role', 'log');
  output.setAttribute('aria-label', 'Stage 1 test logs');
  output.tabIndex = 0;
  element.append(tools, output);
  let run: StageRun | null = null;
  let filtered = false;
  let transcript = '';

  function render(reset: boolean) {
    element.hidden = !run;
    if (!run) return;
    const logs = run.logs ?? [];
    const visible = logs.filter((line) => !filtered || line.level === 'error' || line.level === 'warn');
    issues.setAttribute('aria-pressed', String(filtered));
    const value = visible
      .map((line) => [line.at || '—', line.level.toUpperCase(), line.source, line.text].join('  '))
      .join('\n');
    if (value === transcript && !reset) return;
    transcript = value;
    const scroll = output.scrollTop;
    const follow = reset || output.scrollHeight - scroll - output.clientHeight <= 12;
    copy.disabled = !visible.length;
    const rows = visible.map((line) => {
      const row = create('div');
      row.className = line.level;
      const time = create(
        'time',
        line.at ? new Date(line.at).toLocaleTimeString([], { hour12: false }) : '—',
      );
      time.title = line.at || 'No timestamp in this report';
      row.append(
        time,
        create('b', line.level.toUpperCase()),
        create('span', line.source),
        create('span', line.text),
      );
      return row;
    });
    output.replaceChildren(...rows);
    if (!rows.length)
      output.append(create('p', filtered ? 'No warnings or errors.' : 'Waiting for log entries…'));
    output.scrollTop = follow ? output.scrollHeight : scroll;
  }

  issues.onclick = () => {
    filtered = !filtered;
    render(true);
  };
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText('Stage 1 · ' + run?.runId + '\n' + transcript);
      notify('Test logs copied');
    } catch {
      const selection = window.getSelection();
      selection?.selectAllChildren(output);
      notify('Logs selected. Use Ctrl+C or ⌘C to copy.');
    }
  };
  return {
    element,
    update(next: StageRun | null) {
      const changed = next?.runId !== run?.runId;
      run = next;
      if (changed) filtered = false;
      render(changed);
    },
  };
}
