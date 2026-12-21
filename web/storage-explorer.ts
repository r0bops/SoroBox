import type { LabRun, StorageRow } from '../src/core/lab-types';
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
  send,
  warn,
} from './lab-controls';
import { create, notify, panel } from './ui';

const scalar = new Set([
  'u32',
  'i32',
  'i64',
  'u64',
  'u128',
  'i128',
  'u256',
  'i256',
  'bool',
  'symbol',
  'string',
  'address',
]);
export async function storageExplorer(run: LabRun, changed: () => void) {
  const ref = { id: run.id, revision: run.revision };
  const form = dialog(
    'Storage explorer',
    'Keys read or written by this private worker. Only live, cached data for deployed contracts is shown.',
  );
  panel.style.width = 'min(880px, 95vw)';
  const error = alertBox(),
    rows = box('lab-stack');
  const search = input('', 'Filter by name, value or durability');
  search.type = 'search';
  const contract = select([
    ['', 'All deployments'],
    ...(run.deployments ?? []).map((d): [string, string] => [d.contract, d.alias]),
  ]);
  const status = create('p', 'Reading private ledger entries…');
  status.setAttribute('role', 'status');
  form.append(
    box('lab-inline', field('Deployment', contract), field('Filter storage', search)),
    status,
    error,
    rows,
  );
  const show = (r: StorageRow) =>
    run.deployments?.find((d) => d.contract === r.contract)?.alias ?? r.contract;
  try {
    const { storageRows: all = [], omittedKeys } = await send('storageView', ref);
    function draw() {
      rows.replaceChildren();
      const matches = all.filter(
        (r) =>
          (!contract.value || r.contract === contract.value) &&
          [r.key.display, r.value.display, r.durability, r.value.type, show(r)]
            .join(' ')
            .toLowerCase()
            .includes(search.value.toLowerCase()),
      );
      status.textContent =
        matches.length +
        ' of ' +
        all.length +
        ' entries · ledger ' +
        run.clock?.sequence +
        (omittedKeys ? ' · ' + omittedKeys + ' long keys omitted' : '');
      if (!all.length)
        rows.append(
          create('p', 'Apply a contract call that writes data or read a known key, then reopen this view.'),
        );
      for (const r of matches) {
        const label = box(
          '',
          create('b', show(r) + ' · ' + r.key.display),
          create('small', r.durability + ' · live through ' + r.liveUntil),
        );
        const value = box('', create('code', r.value.display), create('small', r.value.type));
        const inspect = details(
          'Raw XDR',
          create('p', 'Key'),
          create('code', r.key.xdr),
          create('p', 'Value'),
          create('code', r.value.xdr),
        );
        const item = box('storage-line', label, value);
        if (!run.scenario && run.stateMode !== 'captured-observations')
          item.append(btn('Edit value', () => edit(r)));
        rows.append(box('storage-record', item, inspect));
      }
    }
    function edit(row: StorageRow) {
      const typed = scalar.has(row.value.type) && row.value.display.length < 4096;
      const next = input(typed ? row.value.display : row.value.xdr);
      const remove = create('input');
      remove.type = 'checkbox';
      const preview = box('lab-stack');
      const clear = () => {
        error.replaceChildren();
        preview.replaceChildren();
      };
      next.oninput = clear;
      remove.onchange = () => {
        next.disabled = remove.checked;
        clear();
      };
      const review = btn('Preview change', async () => {
        clear();
        form.inert = true;
        try {
          const valueXdr = remove.checked
            ? null
            : typed
              ? (
                  await send('encodeStorage', {
                    ...ref,
                    override: { type: row.value.type, text: next.value },
                  })
                ).storageValueXdr
              : next.value.trim();
          if (!remove.checked && !valueXdr)
            throw Error('Enter a value or explicitly choose Delete this key.');
          const { overridePreview } = await send('previewOverride', {
            ...ref,
            override: {
              kind: 'contract-storage',
              contract: row.contract,
              keyXdr: row.key.xdr,
              valueXdr,
              durability: row.durability,
            },
          });
          const apply = btn(
            'Apply change',
            async () => {
              form.inert = true;
              try {
                const { run: updated } = await send('applyOverride', {
                  ...ref,
                  token: overridePreview!.token,
                });
                if (!panel.open || !form.isConnected) return;
                notify('Storage updated. The previous state is in Snapshots.');
                changed();
                const current = updated ?? data.live.find((r) => r.id === run.id);
                if (current) await storageExplorer(current, changed);
                else panel.close();
              } catch (e) {
                clear();
                warn(error, e);
              } finally {
                form.inert = false;
              }
            },
            'primary',
          );
          preview.append(
            create('code', row.value.display + ' → ' + (remove.checked ? 'Delete' : next.value)),
            create(
              'p',
              'This clears any pending simulation. Applying saves a restore point and records a scenario step.',
            ),
            actions(apply),
          );
        } catch (e) {
          warn(error, e);
        } finally {
          form.inert = false;
        }
      });
      clear();
      form.replaceChildren(
        create('h3', show(row) + ' · ' + row.key.display),
        create('p', row.durability + ' · ' + row.value.type + ' · last live ledger ' + row.liveUntil),
        create('code', 'Current · ' + row.value.display),
        field(typed ? 'New value' : 'New value XDR', next),
        field('Delete this key', remove),
        error,
        actions(
          btn('Back to storage', () => void storageExplorer(run, changed)),
          review,
        ),
        preview,
      );
    }
    search.oninput = draw;
    contract.onchange = draw;
    draw();
  } catch (e) {
    status.textContent = '';
    warn(error, e);
  }
}
