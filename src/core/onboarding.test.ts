import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ONBOARDING_PATHS,
  deploymentReadinessReasons,
  previewDependencies,
  projectRestorePreview,
  rawAndTokenView,
  repairGuidance,
  reviewDeployment,
  suggestRoles,
  summarizeReadiness,
} from './onboarding.js';
import { checkReadiness } from './readiness.js';
import { parseProject } from './project-file.js';
import type { PlaygroundArtifact } from './playground-types.js';

function artifact(overrides: Record<string, unknown> = {}): PlaygroundArtifact {
  const base: PlaygroundArtifact = {
    id: 'art_' + 'a'.repeat(64),
    fileName: 'vault.wasm',
    sizeBytes: 100,
    sha256: 'a'.repeat(64),
    requiredProtocol: 30,
    preRelease: 0,
    backendCeiling: 30,
    compatibility: 'compatible',
    status: 'ready',
    statusLabel: 'Ready',
    deployment: { ready: true },
    functions: [
      {
        name: 'deposit',
        doc: '',
        signature: 'deposit(amount: i128)',
        callable: true,
        inputs: [
          { name: 'amount', doc: '', type: { display: 'i128', kind: 'primitive', supported: true, node: { kind: 'primitive', name: 'i128' } } },
          { name: 'receiver', doc: '', type: { display: 'address', kind: 'primitive', supported: true, node: { kind: 'primitive', name: 'address' } } },
        ],
        outputs: [],
      },
    ],
    constructor: { present: false, doc: '', inputs: [], signature: '', supported: true },
    types: [],
    signatures: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    storedBytesVerified: true,
  };
  return { ...base, ...overrides } as PlaygroundArtifact;
}

test('six entry paths are distinct and readiness always allows drafting', () => {
  assert.deepEqual(ONBOARDING_PATHS.map((path) => path.id), ['empty', 'local-wasm', 'testnet-contract', 'template', 'failed-tx', 'restore']);
  assert.equal(new Set(ONBOARDING_PATHS.map((path) => path.outcome)).size, 6);
  const notReady = summarizeReadiness([
    { id: 'docker', label: 'Docker engine', ready: false, required: true, detail: 'stopped', repair: { linux: 'Start Docker' } },
  ]);
  assert.equal(notReady.ready, false);
  assert.equal(notReady.canDraft, true);
  assert.match(notReady.guidance, /Draft scenarios now/);
  const guidance = repairGuidance(
    { id: 'docker', label: 'Docker engine', ready: false, required: true, detail: 'stopped', repair: { linux: 'Start Docker', windows: 'Start Docker Desktop in WSL2' } },
    'windows',
  );
  assert.equal(guidance.steps[0], 'Start Docker Desktop in WSL2');
  const ready = summarizeReadiness([
    { id: 'docker', label: 'Docker engine', ready: true, required: true, detail: 'ok' },
  ]);
  assert.equal(ready.ready, true);
});

test('readiness probe reports missing dependencies without mutating the host', () => {
  const report = checkReadiness({ rootDir: '/nonexistent-sorobox-root', probeCommands: false, platform: 'linux' });
  assert.equal(report.ready, false);
  assert.equal(report.canDraft, true);
  const worker = report.checks.find((check) => check.id === 'worker')!;
  assert.equal(worker.ready, false);
  assert.match(worker.repair?.linux ?? '', /npm run setup/);
  assert.match(report.network.rpcUrl, /soroban-testnet\.stellar\.org/);
});

test('role suggestions use declared metadata, constructor parameters and known interfaces without guessing ambiguous addresses', () => {
  const suggestions = suggestRoles({
    declaredRoles: [{ name: 'Admin', role: 'Administrator' }],
    constructorInputs: [{ name: 'oracle', type: 'address' }, { name: 'recipient', type: 'address' }],
    functions: [{ name: 'transfer' }, { name: 'release_funds' }],
  });
  assert.ok(suggestions.roles.some((role) => role.name === 'Admin' && role.role === 'Administrator'));
  assert.ok(suggestions.roles.some((role) => role.name === 'oracle' && role.source === 'constructor'));
  assert.ok(suggestions.roles.some((role) => role.name === 'issuer' && role.source === 'known-interface'));
  assert.ok(suggestions.ambiguous.some((item) => item.input === 'recipient'));
  assert.equal(suggestions.roles.some((role) => role.name === 'recipient'), false);
});

test('dependency preview is bounded, shows cycles and marks unverified references', () => {
  const preview = previewDependencies({
    rootArtifact: artifact(),
    availableArtifacts: [{ id: 'art_' + 'b'.repeat(64), sha256: 'b'.repeat(64), fileName: 'lib.wasm' }],
    declaredDependencies: [
      { id: 'lib', kind: 'artifact', sha256: 'b'.repeat(64) },
      { id: 'missing', kind: 'artifact', sha256: 'c'.repeat(64) },
      { id: 'ref', kind: 'address', address: 'not-an-address' },
      { id: 'obs', kind: 'state-read' },
    ],
    scenario: { steps: [{ id: 'one', fn: 'deposit', args: [{ ref: 'missing.dep' }, { deploymentRef: 'Other' }] }] },
  });
  assert.equal(preview.nodes[0]?.status, 'ready');
  assert.equal(preview.nodes.find((node) => node.id === 'lib')?.status, 'ready');
  assert.equal(preview.nodes.find((node) => node.id === 'missing')?.status, 'missing');
  assert.equal(preview.nodes.find((node) => node.id === 'ref')?.status, 'unknown');
  assert.ok(preview.unresolved.some((item) => item.includes('invalid or ambiguous address')));
  assert.equal(preview.truncated, false);
  const refused = deploymentReadinessReasons(
    artifact({
      requiredProtocol: 31,
      deployment: { ready: false, reason: 'Protocol ceiling' },
      status: 'inspection_only',
    }),
  );
  assert.ok(refused.some((reason) => /Protocol 31/.test(reason)));
  assert.ok(refused.some((reason) => /Inspection only/.test(reason)));
});

test('deployment review separates raw units from token display and never starts a worker', () => {
  const env = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Review env',
    actors: [{ name: 'Alice', address: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7', xlm: '1000' }],
  };
  const review = reviewDeployment({
    artifact: artifact(),
    environment: env,
    deployer: 'Alice',
    decimalsByFunction: { deposit: 7 },
    step: {
      kind: 'simulate',
      fn: 'deposit',
      actor: 'Alice',
      args: [
        { type: 'i128', value: '123456789' },
        { actorRef: 'Alice' },
      ],
    },
  });
  assert.equal(review.canDeploy, true);
  assert.equal(review.invocation.args[0]?.rawUnits, '123456789');
  assert.equal(review.invocation.args[0]?.tokenDisplay, '12.3456789');
  assert.equal(review.simulation.willStartWorker, false);
  assert.equal(review.simulation.mutatesOnSimulation, false);
  assert.deepEqual(rawAndTokenView('10000000', 7), { raw: '10000000', token: '1' });
  assert.deepEqual(rawAndTokenView('123', undefined), { raw: '123' });
  const bad = reviewDeployment({
    artifact: artifact({ requiredProtocol: 31, deployment: { ready: false, reason: 'Protocol ceiling' } }),
    environment: env,
    deployer: 'Missing',
  });
  assert.equal(bad.canDeploy, false);
  assert.ok(bad.inspectionOnlyReasons.length >= 2);
});

test('restore preview reports counts and rebuildable runtime without executing', () => {
  const file = parseProject(readFileSync('fixtures/golden/project.v1.json', 'utf8'));
  const preview = projectRestorePreview(file);
  assert.equal(preview.format, 'sorobox');
  assert.equal(preview.isolated, true);
  assert.equal(preview.executesOnImport, false);
  assert.equal(preview.counts.environments, 1);
  assert.equal(preview.counts.localFiles, 1);
  assert.ok(preview.runtimeToRebuild.some((line) => /Private workers are not included/.test(line)));
});
