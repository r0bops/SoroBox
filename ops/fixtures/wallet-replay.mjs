import assert from 'node:assert/strict';

// The UI, compatibility matrix and focused smoke use one reviewed scenario.
export async function checkWalletReplay(cmd, kind, plan) {
  const { environment } = await cmd('environment', { environment: plan.environment });
  const { scenario } = await cmd('scenario', {
    environmentId: environment.id,
    deployments: plan.deployments,
    scenario: plan.scenario,
  });
  const { run } = await cmd('replay', { id: scenario.id, version: scenario.version, all: true });
  assert.equal(run.state, 'passed', run.error);
  assert.equal(run.cleanup, 'Complete');
  assert.equal(run.entries.length, 7);
  const rejected = run.entries.filter((e) => e.rejected);
  assert.equal(rejected.length, 2);
  assert.equal(rejected[1].expectedErrorMatched.code, kind === '07d' ? 3002 : 4);
  const approved = run.entries.find((e) => e.step.id === 'authorized');
  assert(approved.receipt);
  const frames = approved.evidence.frames;
  assert(frames[1].label.endsWith(' · __check_auth'));
  assert.equal(frames[1].parentId, frames[0].id);
  return run;
}
