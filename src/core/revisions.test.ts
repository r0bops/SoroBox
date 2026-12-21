import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseProject } from './project-file.js';
import {
  canonicalPlan,
  digestPlan,
  resolveLegacyArtifactIds,
  stableJson,
  validateContractVersion,
  validateExecutionPlan,
  type ExecutionPlanV1,
} from './revisions.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

function plan(overrides: Partial<ExecutionPlanV1> = {}): ExecutionPlanV1 {
  const digest = 'a'.repeat(64);
  return {
    version: 1,
    requestId: randomUUID(),
    projectId: randomUUID(),
    scenario: { id: randomUUID(), revision: 1, digest },
    artifacts: [
      {
        artifactId: 'art_' + digest,
        sha256: digest,
        fileName: 'vault.wasm',
        requiredProtocol: 30,
        alias: 'vault',
        deployer: 'Alice',
      },
    ],
    environment: {
      id: randomUUID(),
      name: 'Team env',
      actors: [{ name: 'Alice', address: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7', xlm: '1000' }],
      signed: false,
    },
    source: { kind: 'fresh' },
    backend: { id: 'soroban-fork-private', protocol: 30, authorizationProfile: 'trusted-local', connectivity: 'private' },
    requiredCapabilities: [],
    ...overrides,
  };
}

test('execution plans validate before allocation and digest canonically', () => {
  const valid = plan();
  assert.deepEqual(validateExecutionPlan(valid), []);
  const result = digestPlan(valid, sha);
  assert.equal(result.digest, sha(canonicalPlan(valid)));
  const reordered = {
    ...valid,
    environment: { ...valid.environment, name: 'Other env' },
  };
  assert.equal(stableJson({ b: 1, a: 2 }), stableJson({ a: 2, b: 1 }));
  assert.notEqual(result.digest, digestPlan(reordered, sha).digest);
  assert.deepEqual(validateExecutionPlan({ ...valid, version: 2 }), [
    'Only execution plan version 1 is supported.',
  ]);
  assert.ok(validateExecutionPlan({ ...valid, artifacts: [] }).some((issue) => /pin 1–32/.test(issue)));
  assert.ok(
    validateExecutionPlan({ ...valid, artifacts: [{ ...valid.artifacts[0]!, artifactId: 'art_' + 'b'.repeat(64) }] }).some(
      (issue) => /correspond/.test(issue),
    ),
  );
  assert.ok(validateExecutionPlan({ ...valid, source: { kind: 'fixture', id: 'x', contentHash: 'bad' } }).some((issue) => /contentHash/.test(issue)));
  assert.ok(validateExecutionPlan({ ...valid, backend: { ...valid.backend, connectivity: 'public' } }).some((issue) => /connectivity/.test(issue)));
  assert.throws(() => digestPlan({ ...valid, artifacts: [] }, sha), /pin 1–32/);
});

test('legacy artifact references resolve by exact digest, never by filename alone', () => {
  const a = 'a'.repeat(64);
  const b = 'b'.repeat(64);
  const resolved = resolveLegacyArtifactIds(['art_' + a, 'missing'], [{ id: 'art_' + a, sha256: a }], {
    missing: 'missing.wasm',
  });
  assert.deepEqual(resolved[0], { input: 'art_' + a, resolved: true, id: 'art_' + a, sha256: a });
  assert.equal(resolved[1]?.resolved, false);
  assert.match((resolved[1] as { reason: string }).reason, /display name only/);
  const ambiguous = resolveLegacyArtifactIds(['dup'], [
    { id: 'art_' + a, sha256: a },
    { id: 'art_' + b, sha256: b },
  ]);
  assert.equal(ambiguous[0]?.resolved, false);
});

test('contract version records require digest-pinned artifacts and provenance', () => {
  const digest = 'c'.repeat(64);
  const valid = {
    id: randomUUID(),
    contractId: randomUUID(),
    label: 'v1',
    artifactPin: { artifactId: 'art_' + digest, sha256: digest, fileName: 'v.wasm', requiredProtocol: 30 },
    abiFingerprint: 'd'.repeat(64),
    provenance: { kind: 'local-upload', source: 'upload', importedAt: new Date().toISOString() },
    createdAt: new Date().toISOString(),
  };
  assert.deepEqual(validateContractVersion(valid), []);
  assert.ok(validateContractVersion({ ...valid, artifactPin: { ...valid.artifactPin, sha256: 'x' } }).length > 0);
  assert.ok(validateContractVersion({ ...valid, abiFingerprint: 'nope' }).length > 0);
});

test('golden version 1 project and legacy report remain readable', () => {
  const project = parseProject(readFileSync('fixtures/golden/project.v1.json', 'utf8'));
  assert.equal(project.version, 1);
  assert.equal(project.playground?.environments.length, 1);
  assert.equal(project.files?.length, 1);
  const rawReport = JSON.parse(readFileSync('fixtures/golden/legacy-report.v1.json', 'utf8')) as {
    id: string;
    entries: unknown[];
  };
  const sums = readFileSync('fixtures/golden/SHA256SUMS', 'utf8');
  for (const name of ['project.v1.json', 'legacy-report.v1.json']) {
    const line = sums.split('\n').find((entry) => entry.endsWith(name));
    assert.match(line ?? '', /^[a-f0-9]{64}\s{2}fixtures\/golden\//);
  }
  assert.equal(rawReport.entries.length, 1);
  assert.equal((rawReport.entries[0] as { errorInfo: { domain: string } }).errorInfo.domain, 'worker');
});
