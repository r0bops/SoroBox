import { demo } from './demo';
import { previews } from './experiments';
import { type Go, showEvent } from './workflows';
import { all, bind, create, labels, openPanel, option, review } from './ui';

const scenarios = ['Oracle price shock', 'Price conditions', 'Escrow', 'State sanity', 'Role guard'];

export function historyFilters(content: HTMLElement, samples: HTMLElement[]) {
  const rows = [...all('.local-row', content), ...samples];
  const options: Record<string, string[]> = {
    'All scenarios': [...scenarios, 'Other activity'],
    Environment: ['Private sandbox', 'Public testnet', 'Local calculation'],
    Status: ['Passed', 'Pending', 'Failed'],
    [labels('Date range', content).length ? 'Date range' : 'Date']: ['Today', 'Sample day · Dec 13, 2026'],
  };
  const filters = new Map<string, string>();
  const count = labels('8 runs', content)[0];
  const range = labels('1–8 of 8', content)[0];
  const empty = create('div', 'No matching runs. Clear filters');
  empty.className = 'empty-runs';
  samples[0]?.before(empty);
  const controls = new Map<string, HTMLElement>();
  function apply() {
    let visible = 0;
    for (const row of rows) {
      const text = row.textContent.toLowerCase();
      const sample = samples.includes(row);
      const status =
        row.dataset.status ||
        (text.includes('pending') ? 'Pending' : text.includes('failed') ? 'Failed' : 'Passed');
      const environment =
        row.dataset.environment || (text.includes('testnet') ? 'Public testnet' : 'Private sandbox');
      const scenario = scenarios.find((s) => text.includes(s.toLowerCase())) || 'Other activity';
      const date = sample
        ? 'Sample day · Dec 13, 2026'
        : new Date(row.dataset.time!).toDateString() === new Date().toDateString()
          ? 'Today'
          : '';
      row.hidden = [...filters].some(
        ([key, value]) =>
          value !==
          (
            {
              Status: status,
              Environment: environment,
              'All scenarios': scenario,
              Date: date,
              'Date range': date,
            } as Record<string, string>
          )[key],
      );
      if (!row.hidden) visible++;
    }
    for (const [key, control] of controls) {
      control.textContent = filters.get(key) ?? key;
      control.setAttribute('aria-pressed', String(filters.has(key)));
    }
    empty.hidden = visible > 0;
    if (count) count.textContent = visible + ' ' + (visible === 1 ? 'run' : 'runs');
    if (range) range.textContent = visible ? '1–' + visible + ' of ' + rows.length : '0 of ' + rows.length;
  }
  bind(empty, () => {
    filters.clear();
    apply();
  });
  for (const [key, choices] of Object.entries(options)) {
    const control = labels(key, content)[0];
    if (!control) continue;
    controls.set(key, control);
    const button = control.parentElement!;
    bind(
      all('span', button).length === 1 ? button : control,
      () => {
        openPanel(key, 'Filter saved examples and browser activity.');
        for (const choice of choices)
          option(
            choice,
            () => {
              filters.set(key, choice);
              apply();
            },
            filters.get(key) === choice ? 'Selected' : '',
          );
        option('Clear filter', () => {
          filters.delete(key);
          apply();
        });
        option('Clear all filters', () => {
          filters.clear();
          apply();
        });
      },
      key,
    );
  }
  apply();
}

export function comparePicker(go: Go) {
  openPanel('Compare runs', 'Choose a saved comparison or inspect a recent mock result.');
  option('Price conditions · #24 and #25', () => go(9), '9000 → 6500 bps');
  option(
    'Price conditions · #20 and #24',
    () => {
      review(
        'Price conditions',
        'Private sandbox A · Trusted',
        {
          'Run #20': 'Failed · v2',
          'Run #24': 'Passed · v3',
          'Step 07': 'ContractError(7) → void',
          'Steps 08–11': 'Skipped → Passed',
        },
        'Sample comparison',
      );
      option('Open failed run', () => go(10));
      option('Open passed run', () => go(7));
    },
    'Failed → Passed',
  );
  const recent = previews();
  if (recent.length >= 2)
    option(
      'Compare latest local runs',
      () => {
        const [right, left] = recent;
        const changes: Record<string, string> = { Earlier: left.name, Latest: right.name };
        for (let i = 0; i < Math.max(left.steps.length, right.steps.length); i++) {
          const previous = left.steps[i] ?? '—',
            current = right.steps[i] ?? '—';
          if (previous !== current) changes['Step ' + (i + 1)] = previous + ' → ' + current;
        }
        review(
          'Local results',
          Object.keys(changes).length === 2 ? 'All recorded outputs match.' : 'Changed outputs only.',
          changes,
          'Browser comparison',
        );
      },
      'Changed outputs',
    );
  for (const event of demo.events.slice(0, 3)) option(event.title, () => showEvent(event, go), event.status);
}
