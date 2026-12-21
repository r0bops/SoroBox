import type { LabRun } from '../src/core/lab-types';
import { actorOptions, alertBox, box, btn, dialog, field, input, select, send, warn } from './lab-controls';
import { playgroundState } from './playground';
import { create } from './ui';

function amount(raw: string, precision: number) {
  const sign = raw.startsWith('-') ? '-' : '';
  const digits = raw.slice(sign.length).padStart(precision + 1, '0');
  if (!precision) return raw;
  const fraction = digits.slice(-precision).replace(/0+$/, '');
  return sign + digits.slice(0, -precision) + (fraction ? '.' + fraction : '');
}

export function assetBalances(run: LabRun) {
  const form = dialog(
    'Asset balances',
    'Read a private trustline or simulate a token balance for each actor. Use State overrides to change a trustline, or make a token call in the run.',
  );
  const tokens = (run.deployments ?? []).filter((d) =>
    playgroundState()
      .artifacts.find((a) => a.id === d.artifactId)
      ?.functions.some((f) => f.name === 'balance'),
  );
  const actors = run.setup.environment.actors;
  const canCredit = run.capabilities?.overrides.creditTrustline && actors.length > 1;
  if (!tokens.length && !canCredit) {
    form.append(
      create(
        'p',
        'Add a token with balance(address) or start a worker with at least two actors and credit support.',
      ),
    );
    return;
  }
  const options = tokens.map((t): [string, string] => [t.contract, t.alias + ' · balance(address)']);
  if (canCredit) options.push(['', 'Classic credit']);
  const asset = select(options);
  const first = run.entries.map((e) => e.step.override?.request).find((r) => r?.kind === 'classic-credit');
  const code = input(first?.code ?? 'USD'),
    issuer = actorOptions(actors, first?.issuer ?? actors[1]?.name);
  const fields = box('lab-inline', field('Asset code', code), field('Issuer', issuer));
  const rows = box('lab-stack'),
    error = alertBox();
  const reset = () => {
    fields.hidden = !!asset.value;
    rows.replaceChildren();
    error.replaceChildren();
  };
  asset.onchange = code.oninput = issuer.onchange = reset;
  reset();
  const read = btn(
    'Read asset balances',
    async () => {
      reset();
      form.inert = true;
      try {
        const { assetBalances } = await send('assetBalances', {
          id: run.id,
          revision: run.revision,
          ...(asset.value
            ? { contract: asset.value }
            : {
                override: {
                  kind: 'classic-credit',
                  actor: actors.find((a) => a.name !== issuer.value)!.name,
                  issuer: issuer.value,
                  code: code.value.trim(),
                  amountStroops: '0',
                },
              }),
        });
        for (const row of assetBalances ?? []) {
          const label =
            row.balance === null ? 'No trustline' : amount(row.balance, row.decimals) + ' ' + row.symbol;
          rows.append(
            box(
              'studio-line',
              create('b', row.actor),
              box(
                '',
                create('code', label),
                ...(row.limit
                  ? [
                      create(
                        'small',
                        'Limit ' +
                          amount(row.limit, 7) +
                          ' · ' +
                          (row.authorized ? 'authorized' : 'restricted'),
                      ),
                    ]
                  : []),
              ),
            ),
          );
        }
      } catch (e) {
        warn(error, e);
      } finally {
        form.inert = false;
      }
    },
    'primary',
  );
  form.append(field('Asset', asset), fields, read, error, rows);
}
