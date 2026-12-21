import type { LedgerLifetimes, LabRun } from '../src/core/lab-types';
import { actions, alertBox, box, btn, dialog, field, input, select, send, warn } from './lab-controls';
import { create, panel } from './ui';

export function formatXlm(stroops: string) {
  const digits = stroops.padStart(8, '0');
  const fraction = digits.slice(-7).replace(/0+$/, '');
  return digits.slice(0, -7) + (fraction ? '.' + fraction : '') + ' XLM';
}

export function stateOverrideDialog(run: LabRun, done: () => void, showLifetimes = false) {
  const form = dialog(
    showLifetimes ? 'Entry lifetimes' : 'Private state overrides',
    'Preview a change on this worker. Previewing clears any pending simulation. Applying saves a restore point in Snapshots.',
  );
  const ref = { id: run.id, revision: run.revision };
  const error = alertBox();
  const kind = select([
    ['native-xlm', 'Native XLM actor balance'],
    ['contract-storage', 'Contract storage key (ScVal XDR)'],
    ['sep41-token', 'SEP-41 token balance'],
  ]);
  if (run.capabilities?.overrides.creditTrustline)
    kind.add(new Option('Classic credit trustline', 'classic-credit'));
  if (run.capabilities?.ttl.expiryEnforcement)
    kind.add(new Option('Entry lifetimes', 'lifetime', false, showLifetimes));
  const contracts = run.deployments ?? (run.deployment ? [run.deployment] : []);
  const contract = select(contracts.map((d) => [d.contract, d.alias + ' · ' + d.contract]));
  const actors = run.setup.environment.actors;
  const actor = select(actors.map((a) => [a.name, a.name + ' · ' + a.address.slice(0, 8) + '…']));
  const issuer = select(
    actors.map((a) => [a.name, a.name]),
    actors[1]?.name,
  );
  const code = input('USDC');
  code.maxLength = 12;
  const limit = input('', 'Preserve limit');
  limit.maxLength = 24;
  limit.inputMode = 'decimal';
  const authorized = select([
    ['', 'Keep current status'],
    ['yes', 'Authorized'],
    ['no', 'Restricted'],
  ]);
  const entry = select([]);
  const liveUntil = input();
  liveUntil.type = 'number';
  liveUntil.required = true;
  let list: LedgerLifetimes | undefined;
  function drawLifetime() {
    const item = list?.entries.find((e) => e.id === entry.value);
    if (!list || !item) return;
    liveUntil.removeAttribute('aria-label');
    liveUntil.min = String(Math.max(list.sequence, item.liveUntil + 1));
    liveUntil.max = String(list.maxLiveUntil);
    liveUntil.value = String(Math.min(list.maxLiveUntil, Math.max(list.sequence, item.liveUntil) + 4096));
    fields.replaceChildren(
      create(
        'p',
        'Worker ledger ' +
          list.sequence +
          ' · ' +
          list.entries.length +
          ' cached entries. Temporary keys disappear after their last live ledger. Archived persistent entries require restoration.',
      ),
      field('Ledger entry', entry),
      create('code', 'Ledger key XDR · ' + item.key + (item.truncated ? '…' : '')),
      create(
        'p',
        (item.archived ? 'Archived' : 'Live') +
          ' · Last live ledger ' +
          item.liveUntil +
          ' · ' +
          Math.max(0, item.liveUntil - list.sequence) +
          ' ledgers remaining',
      ),
      field(
        item.archived ? 'Restore through ledger' : 'Extend through ledger',
        liveUntil,
        'Maximum ' + list.maxLiveUntil + '. This changes the private worker only.',
      ),
    );
    preview.disabled = Number(liveUntil.min) > list.maxLiveUntil;
  }
  async function loadLifetimes() {
    fields.replaceChildren(create('p', 'Reading worker lifetimes…'));
    preview.disabled = true;
    try {
      const result = await send('lifetimes', ref);
      if (!form.isConnected || kind.value !== 'lifetime') return;
      list = result.lifetimes;
      if (!list?.entries.length) throw Error('No cached entries with a known last live ledger.');
      entry.replaceChildren(
        ...list.entries.map(
          (item) =>
            new Option(
              item.kind +
                ' · ' +
                item.id.slice(0, 12) +
                ' · ' +
                (item.archived ? 'archived' : 'through ' + item.liveUntil),
              item.id,
            ),
        ),
      );
      drawLifetime();
    } catch (failure) {
      if (kind.value === 'lifetime') warn(error, failure);
    }
  }
  entry.onchange = drawLifetime;
  const xlm = input('', 'e.g. 100.25');
  xlm.inputMode = 'decimal';
  xlm.maxLength = 24;
  const amount = input('', 'Exact integer');
  const holder = select([
    ...actors.map((a): [string, string] => [a.address, a.name + ' · ' + a.address.slice(0, 8) + '…']),
    ...contracts.map((d): [string, string] => [d.contract, d.alias + ' · ' + d.contract.slice(0, 8) + '…']),
    ['', 'Other account or contract…'],
  ]);
  const address = input('', 'G… or C…');
  const key = input('', 'ScVal XDR base64');
  const value = input('', 'ScVal XDR base64');
  const durability = select([
    ['persistent', 'Persistent'],
    ['temporary', 'Temporary'],
  ]);
  const fields = box('lab-stack');
  const result = box('lab-stack');
  let generation = 0;
  function invalidate() {
    generation++;
    result.replaceChildren();
    error.textContent = '';
  }
  function draw() {
    invalidate();
    actor.removeAttribute('aria-label');
    xlm.removeAttribute('aria-label');
    xlm.value = '';
    fields.replaceChildren();
    preview.disabled = false;
    if (kind.value === 'lifetime') {
      void loadLifetimes();
      return;
    }
    if (kind.value === 'classic-credit') {
      if (actors.length < 2) {
        fields.append(
          create('p', 'Add a second actor to the recipe and start a new worker to choose a distinct issuer.'),
        );
        preview.disabled = true;
        return;
      }
      fields.append(
        field('Asset issuer', issuer),
        field('Asset code', code),
        field('Trustline holder', actor),
        field(
          'New credit balance',
          xlm,
          'Use up to seven decimals. No network transaction or reserve change occurs.',
        ),
        field('Credit limit', limit, 'New lines default to the maximum limit.'),
        field('Trustline authorization', authorized, 'New lines default to authorized.'),
      );
      return;
    }
    if (kind.value === 'native-xlm') {
      fields.append(
        field('Target actor', actor),
        field('New balance (XLM)', xlm, 'Enter the total balance with up to seven decimal places.'),
      );
      return;
    }
    fields.append(field('Target contract', contract));
    if (kind.value === 'contract-storage') {
      fields.append(
        field('Storage key XDR', key),
        field('Storage value XDR', value, 'Leave blank to delete this key.'),
        field('Durability', durability),
      );
    } else {
      fields.append(field('Token holder', holder));
      if (!holder.value) fields.append(field('Holder address', address));
      fields.append(
        field(
          'Amount (raw base units)',
          amount,
          'Enter the total balance in token base units. Requires a compatible token adapter.',
        ),
      );
    }
  }
  function stroops(text: string) {
    if (!/^\d+(\.\d{1,7})?$/.test(text))
      throw Error('Enter a non-negative amount with up to seven decimal places.');
    const [whole, fraction = ''] = text.split('.');
    return BigInt(whole + fraction.padEnd(7, '0')).toString();
  }
  function request() {
    if (kind.value === 'lifetime') {
      const item = list?.entries.find((e) => e.id === entry.value);
      if (!item || !liveUntil.checkValidity())
        throw Error('Choose a later last live ledger within the worker limit.');
      return {
        kind: kind.value,
        entryId: item.id,
        restore: item.archived,
        liveUntilLedgerSeq: liveUntil.valueAsNumber,
      };
    }
    if (kind.value === 'native-xlm' || kind.value === 'classic-credit') {
      return {
        kind: kind.value,
        ...(kind.value === 'classic-credit'
          ? {
              issuer: issuer.value,
              code: code.value.trim(),
              ...(limit.value.trim() ? { creditLimit: stroops(limit.value.trim()) } : {}),
              ...(authorized.value ? { authorized: authorized.value === 'yes' } : {}),
            }
          : {}),
        actor: actor.value,
        amountStroops: stroops(xlm.value.trim()),
      };
    }
    if (kind.value === 'contract-storage')
      return {
        kind: kind.value,
        contract: contract.value,
        keyXdr: key.value.trim(),
        valueXdr: value.value.trim() || null,
        durability: durability.value,
      };
    return {
      kind: kind.value,
      contract: contract.value,
      address: holder.value || address.value.trim(),
      amount: amount.value.trim(),
    };
  }
  form.oninput = invalidate;
  kind.onchange = holder.onchange = draw;
  const preview = btn('Preview override', async () => {
    invalidate();
    const version = generation;
    preview.disabled = true;
    try {
      const override = request();
      const response = await send('previewOverride', { ...ref, override });
      if (version !== generation || !form.isConnected) return;
      const p = response.overridePreview!;
      const format = (amount: string) =>
        amount === 'absent'
          ? 'Absent'
          : formatXlm(amount).replace(/XLM$/, 'code' in override ? (override.code ?? 'XLM') : 'XLM');
      const summary =
        'amountStroops' in override && override.amountStroops
          ? format(p.oldValue) + ' → ' + format(override.amountStroops)
          : p.oldValue + ' → ' + p.proposed.proposed + ' (' + p.proposed.units + ')';
      result.append(create('b', p.proposed.target), create('code', summary));
      if (override.kind === 'classic-credit' || override.kind === 'lifetime') result.append(create('p', p.detail));
      if (override.kind === 'contract-storage') {
        result.append(
          create('code', override.valueXdr || 'Delete key'),
          create('p', p.detail + ' · TTL ' + (p.ttl ?? 'not reported')),
        );
      }
      const apply = btn(
        'Apply override',
        async () => {
          if (version !== generation) return;
          form.inert = true;
          try {
            await send('applyOverride', { ...ref, token: p.token });
            if (form.isConnected && panel.open) {
              panel.close();
              done();
            }
          } catch (failure) {
            invalidate();
            warn(error, failure);
          } finally {
            form.inert = false;
          }
        },
        'primary',
      );
      result.append(actions(apply));
    } catch (failure) {
      if (version === generation) warn(error, failure);
    } finally {
      preview.disabled = false;
    }
  });
  form.append(field('Override type', kind), fields, error, actions(preview), result);
  draw();
}
