import type { Environment, LabRun } from '../src/core/lab-types';
import type { HistoryDataset } from '../src/core/history-types';
import {
  actions,
  alertBox,
  box,
  btn,
  data,
  details,
  dialog,
  field,
  input,
  select,
  syncLab,
  warn,
} from './lab-controls';
import { projectFetch } from './storage';
import { refreshPlayground } from './playground';
import { create, panel } from './ui';
import { navigateWorkspace } from './routes';

async function historyRequest(body: object) {
  if (!data.csrf) await syncLab();
  const reply = await projectFetch('/api/playground/fixtures', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SoroBox-Session': data.csrf! },
    body: JSON.stringify(body),
  });
  const result = await reply.json();
  if (!reply.ok) throw Error(result.error?.message ?? 'History request failed.');
  return result as {
    run?: LabRun;
    dataset?: HistoryDataset;
    earliest?: number;
    latest?: number;
    heights?: number[];
  };
}

export function openHistory(env: Environment) {
  const form = dialog(
    'Recorded ledger',
    'Start a private copy using ' +
      env.name +
      '. Select a history file or capture a testnet contract now. Offline execution uses only the selected height and local test actors.',
  );
  const contract = input('', 'C…');
  const file = input();
  file.type = 'file';
  file.accept = '.json,application/json';
  const keys = create('textarea');
  keys.rows = 3;
  keys.placeholder = 'One base64 ledger key per line';
  const preview = box('lab-stack');
  const status = create('p');
  status.setAttribute('role', 'status');
  const error = alertBox();
  const capture = btn(
    'Capture current height',
    () =>
      void load(async () => {
        const result = await historyRequest({
          action: 'captureHeight',
          contract: contract.value.trim(),
          keys: keys.value.split(/\s+/).filter(Boolean),
        });
        return result.dataset!;
      }, 'Reading the instance, WASM and ledger header…'),
  );
  const sequence = input('', 'Ledger number');
  sequence.type = 'number';
  sequence.min = '1';
  sequence.max = '4294967295';
  const recentHint = create(
    'p',
    'Choose a height up to 32 ledgers before the current head. SoroBox verifies the headers and reverses recorded changes. Missing or ambiguous data stops the capture.',
  );
  const archives = box('lab-stack');
  async function discover(archive: boolean) {
    form.inert = true;
    error.textContent = '';
    status.textContent = archive ? 'Checking the pinned archive index…' : 'Reading the current testnet head…';
    try {
      if (archive) {
        const { heights } = await historyRequest({ action: 'archiveIndex' });
        const chooser = select(heights!.map((h) => [String(h), 'Ledger ' + h]));
        const open = btn(
          'Load pinned ledger',
          () =>
            void load(async () => {
              const result = await historyRequest({
                action: 'loadArchive',
                contract: contract.value.trim(),
                ledger: Number(chooser.value),
              });
              return result.dataset!;
            }, 'Verifying the archive file and header against server pins…'),
        );
        archives.replaceChildren(field('Archived height', chooser), actions(open));
      } else {
        const { earliest, latest } = await historyRequest({ action: 'recentWindow' });
        recentHint.textContent =
          'Available now · ' +
          earliest +
          ' – ' +
          latest +
          '. The window moves with testnet. Missing keys or incomplete changes stop the capture.';
        sequence.value = String(Math.max(earliest!, latest! - 1));
      }
    } catch (e) {
      warn(error, e);
    } finally {
      form.inert = false;
      status.textContent = '';
    }
  }
  const recent = btn(
    'Capture recent ledger',
    () =>
      void load(async () => {
        const ledger = Number(sequence.value);
        if (!Number.isSafeInteger(ledger) || ledger < 1) throw Error('Choose a positive ledger number.');
        const result = await historyRequest({
          action: 'captureRecent',
          contract: contract.value.trim(),
          ledger,
          keys: keys.value.split(/\s+/).filter(Boolean),
        });
        return result.dataset!;
      }, 'Checking each ledger and reversing entry and lifetime changes…'),
  );
  file.onchange = () => {
    const source = file.files?.[0];
    if (!source) return;
    void load(async () => {
      if (source.size > 32 * 1024 * 1024) throw Error('Choose a history dataset under 32 MiB.');
      return JSON.parse(await source.text());
    }, 'Opening local history…');
  };
  async function load(fetchDataset: () => Promise<HistoryDataset>, message: string) {
    preview.replaceChildren();
    error.textContent = '';
    status.textContent = message;
    form.inert = true;
    try {
      const dataset = await fetchDataset();
      if (
        dataset?.format !== 'sorobox-history' ||
        dataset.version !== 1 ||
        !Array.isArray(dataset.ledgers) ||
        !dataset.ledgers.length ||
        dataset.ledgers.length > 64
      )
        throw Error('Choose a SoroBox history v1 dataset with up to 64 heights.');
      const picker = select(
        dataset.ledgers.map(({ header }) => [
          String(header.sequence),
          'Ledger ' + header.sequence + ' · Protocol ' + header.protocol,
        ]),
      );
      const summary = create('p');
      function showHeight() {
        const record = dataset.ledgers[picker.selectedIndex];
        if (typeof record.provenance.contract === 'string') contract.value = record.provenance.contract;
        summary.textContent =
          record.entries.length +
          ' recorded keys · Unix time ' +
          record.header.closeTime +
          ' · ' +
          record.provenance.source +
          ' · ' +
          record.provenance.method;
      }
      picker.onchange = showHeight;
      showHeight();
      const save = btn('Download history JSON', () => {
        const anchor = create('a');
        anchor.href = URL.createObjectURL(new Blob([JSON.stringify(dataset)], { type: 'application/json' }));
        anchor.download = 'ledger-' + picker.value + '.sorobox-history.json';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(anchor.href), 2000);
      });
      const start = btn(
        'Start offline worker',
        async () => {
          form.inert = true;
          error.textContent = '';
          status.textContent = 'Validating the header and attaching the archived contract…';
          try {
            const { run } = await historyRequest({
              action: 'startHeight',
              environmentId: env.id,
              contract: contract.value.trim(),
              dataset,
              ledger: Number(picker.value),
            });
            if (!run || run.state !== 'active')
              throw Error(run?.error ?? 'Could not open the recorded ledger.');
            await refreshPlayground();
            await syncLab();
            if (form.isConnected && panel.open) {
              panel.close();
              navigateWorkspace('environments', 'run/' + run.id, true);
            }
          } catch (e) {
            warn(error, e);
          } finally {
            form.inert = false;
            status.textContent = '';
          }
        },
        'primary',
      );
      preview.append(
        field('Recorded height', picker),
        summary,
        create(
          'p',
          'Starting registers the verified WASM in this project. Keep the JSON to reopen the original state. The server checks the header digest. Ledger entries rely on the recorded provider.',
        ),
        actions(save, start),
      );
    } catch (e) {
      warn(error, e);
    } finally {
      form.inert = false;
      status.textContent = '';
    }
  }
  form.append(
    field('Contract address', contract, 'Use the address recorded in the dataset.'),
    field('Open history JSON', file),
    details(
      'Capture from Stellar testnet',
      create(
        'p',
        'Read the current instance, code and fee settings together. Include additional keys required by the functions you want to call.',
      ),
      field('Additional ledger keys', keys),
      actions(capture),
      recentHint,
      field('Recent ledger', sequence),
      actions(
        btn('Check latest height', () => void discover(false)),
        recent,
      ),
    ),
    details(
      'Load from a pinned archive',
      create(
        'p',
        'Enter a contract address above. Your server operator can pin an archive of older ledgers. The archive supplies the recorded entries.',
      ),
      actions(btn('List archived heights', () => void discover(true))),
      archives,
    ),
    preview,
    status,
    error,
  );
}
