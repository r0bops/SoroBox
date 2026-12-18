import type { LabRun, Step, Argument } from '../src/core/lab-types';
import type { PlaygroundArtifact } from '../src/core/playground-types';
import { tokenDisplay } from '../src/core/token-units';
import { create } from './ui';
import { box, btn, actions } from './lab-controls';

export type TokenInfo = { decimals: number; symbol: string };
type Call = Pick<Step, 'deployment' | 'fn' | 'args'>;

export function tokenInfo(artifact: PlaygroundArtifact, alias: string, calls: Call[]): TokenInfo | undefined {
  if (
    !['balance', 'decimals', 'symbol'].every((name) =>
      artifact.functions.some((fn) => fn.callable && fn.name === name),
    )
  )
    return;
  const init = calls.findLast((c) => c.deployment === alias && c.fn === 'initialize');
  const value = (arg?: Argument) => (arg && 'value' in arg ? arg.value : undefined);
  const decimals = Number(value(init?.args[1]));
  const symbol = value(init?.args[3]);
  if (typeof symbol === 'string' && Number.isInteger(decimals) && decimals >= 0 && decimals <= 38)
    return { decimals, symbol };
}

export function appliedCalls(run: LabRun) {
  return run.entries.flatMap((e) =>
    e.receipt?.status === 'SUCCESS' && !e.error && e.args
      ? [{ deployment: e.deployment, fn: e.step.fn, args: e.args }]
      : [],
  );
}

// Show only recorded state reads. Simulations and external calls are never inferred balances.
export function tokenPanel(
  run: LabRun,
  artifact: PlaygroundArtifact,
  alias: string,
  info: TokenInfo,
  choose: (name: string) => void,
  balance: (name: string) => void,
) {
  const panel = box(
    'lab-note',
    create('b', info.symbol + ' · ' + info.decimals + ' decimals'),
    create('p', 'Last balance reads on ' + alias + '. Read again after a write to compare.'),
  );
  for (const actor of run.setup.environment.actors) {
    const reads = run.entries.filter(
      (e) =>
        e.deployment === alias &&
        e.step.fn === 'balance' &&
        e.artifactSha256 === artifact.sha256 &&
        ['read', 'assert'].includes(e.step.kind) &&
        !e.error &&
        e.args?.[0]?.value === actor.address &&
        e.result?.type === 'i128',
    );
    const values = reads.slice(-2).map((e) => {
      const raw = String(e.result!.value);
      return tokenDisplay(raw, info.decimals) + ' ' + info.symbol + ' (' + raw + ' raw)';
    });
    panel.append(
      box(
        'lab-row',
        create('code', actor.name + ' · ' + (values.join(' → ') || 'No read yet')),
        btn('Read ' + actor.name + ' balance', () => balance(actor.name)),
      ),
    );
  }
  const supported = ['mint', 'transfer', 'burn', 'approve', 'allowance', 'transfer_from'].filter((name) =>
    artifact.functions.some((fn) => fn.name === name && fn.callable),
  );
  panel.append(actions(...supported.map((name) => btn(name.replace('_', ' '), () => choose(name)))));
  return panel;
}
