import { create, openPanel, panel } from './ui';
import { box, btn, send } from './lab-controls';
import { refreshPlayground, registerProjectWasm } from './playground';
import { localApiOrigin } from './local-api';
import './regression.css';

type Run = {
  status: string;
  sha256: string;
  error: string | null;
  ledger: number;
  cpu: string | null;
  memory: string | null;
  writes: number;
  after: { account: string; vault: string } | null;
  storage: unknown[];
  returnXdr: string | null;
};
type Bundle = {
  origin: { kind: 'private' | 'testnet'; ledger?: number; history?: unknown };
  tx: { hash: string; contract: string; fn: string; args: string[] };
  result: { original: Run; fixed: Run };
};

function download(bundle: Bundle) {
  const link = create('a');
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(bundle, null, 2) + '\n'], { type: 'application/json' }),
  );
  link.download = 'regression.sorobox.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function detail(label: string, text: string) {
  const details = create('details');
  details.append(create('summary', label), create('code', text));
  return details;
}

function diff(a: Run, b: Run) {
  const table = create('table');
  const head = table.createTHead().insertRow();
  for (const text of ['Metric', 'Original', 'Fixed', 'Change']) head.append(create('th', text));
  const body = table.createTBody();
  function metric(label: string, left: string | number | null, right: string | number | null) {
    const row = body.insertRow();
    row.append(create('th', label));
    for (const value of [left, right])
      row.insertCell().textContent = value == null ? '—' : BigInt(value).toLocaleString('en-US');
    if (left != null && right != null) {
      const delta = BigInt(right) - BigInt(left);
      row.insertCell().textContent = (delta > 0n ? '+' : '') + delta.toLocaleString('en-US');
    } else row.insertCell().textContent = '—';
  }
  metric('CPU', a.cpu, b.cpu);
  metric('Memory (B)', a.memory, b.memory);
  metric('Ledger changes', a.writes, b.writes);
  if (a.after && b.after) {
    metric('Account', a.after.account, b.after.account);
    metric('Vault', a.after.vault, b.after.vault);
  }
  return table;
}

export async function openRegression() {
  openPanel('Failed TX → Proven Fix');
  const root = box('orbit');
  const content = box('orbit-content');
  const tabs = box('orbit-tabs');
  panel.append(root);
  root.append(tabs, content);
  let bundle: Bundle;
  let recorded = true;
  let step = 0;
  function draw(index: number) {
    step = index;
    content.replaceChildren();
    const { original: a, fixed: b } = bundle.result;
    const demo = bundle.origin.kind === 'private';
    const select = (label: string, i: number) => {
      const button = btn(label, () => draw(i));
      button.setAttribute('aria-pressed', String(step === i));
      return button;
    };
    tabs.replaceChildren(select('01 Failure', 0), select('02 Compare', 1), select('03 Export', 2));
    const title = create(
      'small',
      recorded
        ? 'Recorded walkthrough · Private transaction'
        : 'Local replay · Testnet ledger ' +
            bundle.origin.ledger +
            (bundle.origin.history ? ' · Previous ledger' : ' · Captured at reproduction'),
    );
    content.append(title);
    if (step === 0) {
      content.append(
        create('h3', demo ? 'Why did deposit(100) fail?' : bundle.tx.fn + ' failed'),
        create(
          'p',
          demo
            ? 'The account holds 100 units. The original vault rejects a deposit equal to the available balance. Contract error #3 leaves both balances unchanged.'
            : 'The original build failed again using captured reads. The sandbox uses trusted local authorization.',
        ),
        create('code', bundle.tx.hash),
        detail(
          'Invocation and error',
          [bundle.tx.contract, bundle.tx.fn, ...bundle.tx.args, a.error].join('\n'),
        ),
        btn('Compare both WASMs →', () => draw(1), 'primary'),
      );
      if (localApiOrigin) content.append(btn('Paste a failed testnet TX', () => void live()));
      else
        content.append(
          create(
            'p',
            'Browser only. To paste your own testnet TX, run docker compose up and open the local sandbox.',
          ),
        );
    } else if (step === 1) {
      const cards = box('orbit-results');
      for (const [name, run] of [
        ['Original', a],
        ['Fixed', b],
      ] as const) {
        const card = box(
          '',
          create('b', name + ' · ' + run.status),
          create('small', run.sha256.slice(0, 16) + '…'),
        );
        cards.append(card);
      }
      content.append(
        create('h3', 'Same call, same captured reads'),
        cards,
        create(
          'p',
          demo
            ? 'The fix changes >= to >. The vault accepts the full balance and receives 100 units.'
            : 'Both builds ran privately. Review the actual storage changes before treating success as correct behavior.',
        ),
        diff(a, b),
        create('p', 'CPU in instructions · Memory in bytes · Private ledger ' + a.ledger),
        detail('WASM digests, return XDR and storage', JSON.stringify(bundle.result, null, 2)),
        btn('Export regression →', () => draw(2), 'primary'),
      );
    } else {
      content.append(
        create('h3', 'Keep the failure in CI'),
        create(
          'p',
          'This file includes both WASMs, the unsigned call, captured reads and expected results. Review the data before sharing.',
        ),
        btn('Download regression fixture', () => download(bundle), 'primary'),
        create(
          'p',
          'Save the download in the repository root. With the worker installed or Compose running, run',
        ),
        create('code', 'npm run judge:demo -- --require-worker regression.sorobox.json'),
        create('p', 'A mismatch, missing read or unavailable worker exits with a nonzero status.'),
      );
    }
    panel.scrollTop = 0;
  }
  async function live() {
    tabs.replaceChildren();
    content.replaceChildren(
      create('h3', 'Reproduce a testnet invocation'),
      create(
        'p',
        'Use a single failed Soroban call. We use captured state or supported recent history and replay locally with trusted authorization. No transaction is broadcast. The candidate is saved in Contracts.',
      ),
    );
    const hash = create('input');
    hash.placeholder = '64-character testnet TX hash';
    hash.setAttribute('aria-label', 'Failed testnet transaction hash');
    const file = create('input');
    file.type = 'file';
    file.accept = '.wasm';
    file.setAttribute('aria-label', 'Fixed WASM');
    const status = create('p');
    status.setAttribute('role', 'status');
    const back = btn('Back', () => draw(0));
    const run = btn(
      'Reproduce and compare',
      async () => {
        run.disabled = back.disabled = true;
        try {
          const candidate = file.files?.[0];
          const id = hash.value.trim();
          if (!/^[a-f0-9]{64}$/i.test(id)) throw Error('Enter a 64-character transaction hash.');
          if (!candidate) throw Error('Select a fixed WASM.');
          status.textContent = 'Checking the fixed WASM…';
          if (!(await refreshPlayground()).available)
            throw Error('Start docker compose up and open http://127.0.0.1:5191/sandbox.');
          const artifact = await registerProjectWasm(candidate);
          status.textContent = 'Reading testnet, then replaying both versions privately…';
          const result = await send('proveFix', { id, artifactId: artifact.id });
          if (!result.regression) throw Error('Comparison unavailable.');
          recorded = false;
          bundle = result.regression as Bundle;
          draw(1);
        } catch (error) {
          status.textContent = (error as Error).message;
        } finally {
          run.disabled = back.disabled = false;
        }
      },
      'primary',
    );
    content.append(hash, create('h3', 'Fixed WASM'), file, run, status, back);
    hash.focus();
  }
  content.textContent = 'Loading recorded evidence…';
  try {
    const response = await fetch('/failed-tx.sorobox.json');
    if (!response.ok) throw Error();
    bundle = await response.json();
    draw(0);
  } catch {
    content.textContent = 'Recorded evidence unavailable. Reload the local build and retry.';
  }
}
