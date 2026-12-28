import { readFileSync } from 'node:fs';
import { parseFixture, sealFixture } from './fixture.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  compareReplayExpectation,
  createDebugBundle,
  decodedArtifacts,
  decodedRecord,
  parseDebugBundle,
  previewDebugBundle,
  type DebugBundleV1,
} from './debug-bundle.js';
import type { LabRun } from './lab-types.js';

const actor = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';

function sampleRun(overrides: Partial<LabRun> = {}): LabRun {
  return {
    id: 'lab-' + 'a'.repeat(32),
    launchId: 'launch-secret',
    revision: 2,
    name: 'Deposit failure',
    state: 'failed',
    started: new Date().toISOString(),
    expires: new Date().toISOString(),
    finished: new Date().toISOString(),
    cleanup: 'Complete',
    protocol: 30,
    backend: '0.9.5',
    authorizationMode: 'trusted-local',
    stateMode: 'live-lazy-reads',
    worker: 'worker-private-id',
    setup: {
      environment: { id: 'env-1', name: 'Team env', actors: [{ name: 'Alice', address: actor, xlm: '1000' }] },
      artifactId: 'art_' + 'a'.repeat(64),
      file: 'vault.wasm',
      deployer: 'Alice',
      constructorArgs: [],
      deployments: [
        { alias: 'vault', artifactId: 'art_' + 'a'.repeat(64), file: 'vault.wasm', deployer: 'Alice', constructorArgs: [] },
      ],
    },
    deployments: [
      {
        id: 'dep-1',
        alias: 'vault',
        contract: 'CAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
        upload: 'u',
        deploy: 'd',
        ledger: 10,
        artifactSha256: 'a'.repeat(64),
        verifiedCodeSha256: 'a'.repeat(64),
      },
    ],
    scenario: {
      id: '11111111-1111-4111-8111-111111111111',
      version: 1,
      name: 'Deposit and read',
      setup: {
        environment: { id: 'env-1', name: 'Team env', actors: [{ name: 'Alice', address: actor, xlm: '1000' }] },
        artifactId: 'art_' + 'a'.repeat(64),
        file: 'vault.wasm',
        deployer: 'Alice',
        constructorArgs: [],
      },
      steps: [
        { id: 'deposit', kind: 'apply', actor: 'Alice', fn: 'deposit', args: [{ type: 'i128', value: '1' }] },
        { id: 'balance', kind: 'read', actor: 'Alice', fn: 'balance', args: [] },
      ],
    },
    entries: [
      {
        step: { id: 'deposit', kind: 'apply', actor: 'Alice', fn: 'deposit', args: [{ type: 'i128', value: '1' }] },
        at: new Date().toISOString(),
        duration: 3,
        error: 'Contract rejected · NegativeAmount (#1).',
        errorInfo: {
          domain: 'contract',
          code: 'Error(Contract, #1)',
          contractCode: 1,
          contractError: 'NegativeAmount',
          message: 'Contract rejected · NegativeAmount (#1).',
          next: 'Review the input.',
        } as never,
        storage: [{ key: 'balance', before: '100', after: '99' }],
      },
    ],
    logs: [
      '20 Dec · read https://soroban-testnet.stellar.org/auth?token=abc123',
      'local path /home/alice/private/workspace/vault.wasm api_key=supersecret',
      'seed S' + 'A'.repeat(55),
    ],
    ...overrides,
  };
}

function tinyWasm(): Buffer {
  // Minimal valid WASM magic/version plus an empty custom section-free header.
  return Buffer.from('0061736d01000000', 'hex');
}

test('debug bundles redact secrets, URLs and private paths before sealing and verify every hash on parse', () => {
  const wasm = tinyWasm();
  const wasmSha = createHash('sha256').update(wasm).digest('hex');
  const bundle = createDebugBundle({
    name: 'Share deposit failure',
    mode: 'derived',
    run: sampleRun(),
    scenario: sampleRun().scenario,
    artifacts: [
      { fileName: 'vault.wasm', sha256: wasmSha, bytes: wasm, requiredProtocol: 30 },
    ],
    signed: false,
    protocol: 30,
    authorizationMode: 'trusted-local',
  });
  const raw = JSON.stringify(bundle);
  assert.ok(!raw.includes('S' + 'A'.repeat(55)));
  assert.ok(!raw.includes('supersecret'));
  assert.ok(!raw.includes('https://soroban-testnet.stellar.org'));
  assert.ok(!raw.includes('/home/alice'));
  assert.ok(!raw.includes('worker-private-id'));
  assert.ok(!raw.includes('launch-secret'));
  assert.ok(bundle.manifest.redactions.length >= 1);
  const parsed = parseDebugBundle(JSON.parse(raw));
  assert.equal(parsed.manifest.contentHash, bundle.manifest.contentHash);
  const report = decodedRecord<LabRun>(parsed, 'report')!;
  assert.equal(report.worker, undefined);
  assert.match(report.logs[0]!, /<redacted-url>/);
  const preview = previewDebugBundle(parsed);
  assert.equal(preview.valid, true);
  assert.equal(preview.executesOnImport, false);
  assert.ok(preview.records.some((item) => item.kind === 'report' && item.fields.includes('entries')));
  assert.ok(preview.omissions.some((item) => /fixture/i.test(item)));
  // Artifact bytes decode only after digest and magic validation.
  const artifacts = decodedArtifacts(parsed);
  assert.equal(artifacts[0]?.bytes.length, 8);

  // Tampered record data fails the record digest before decoding.
  const tampered = structuredClone(bundle);
  tampered.records[0]!.data = tampered.records[0]!.data.replace(/^./, 'x');
  assert.throws(() => parseDebugBundle(tampered), /hash|modified|corrupt/i);
  // Tampered manifest mode fails the manifest hash.
  const modeTampered = structuredClone(bundle);
  modeTampered.manifest.mode = 'replayable';
  assert.throws(() => parseDebugBundle(modeTampered), /manifest hash/i);
  // Unknown future versions are rejected with recovery guidance.
  assert.throws(
    () => parseDebugBundle({ ...bundle, version: 99 }),
    (error: Error & { code?: string }) => error.code === 'UNSUPPORTED_BUNDLE_VERSION',
  );
  // External URLs are rejected in decoded JSON records.
  const urlBundle = structuredClone(bundle);
  const reportRecord = urlBundle.records.find((item) => item.kind === 'report')!;
  reportRecord.data = reportRecord.data.replace('Deposit failure', 'https://evil.example/x');
  reportRecord.sha256 = createHash('sha256').update(reportRecord.data).digest('hex');
  reportRecord.bytes = Buffer.byteLength(reportRecord.data);
  urlBundle.manifest.refs = urlBundle.records.map(({ data: _data, ...ref }) => ref);
  assert.throws(() => parseDebugBundle(urlBundle), /URL|external/i);
});

test('invalid artifact bytes and oversized bundles are rejected; evidence-only bundles cannot execute', () => {
  const badArtifact = (() => {
    try {
      createDebugBundle({
        name: 'bad',
        mode: 'derived',
        artifacts: [{ fileName: 'bad.wasm', sha256: 'b'.repeat(64), bytes: Buffer.from('not wasm'), requiredProtocol: 30 }],
      });
    } catch (error) {
      return error as Error & { code?: string };
    }
    throw Error('expected rejection');
  })();
  assert.equal(badArtifact.code, 'INVALID_ARTIFACT');

  const many: Array<{ id: string; kind: 'metadata'; data: string }> = [];
  void many;
  assert.throws(
    () =>
      createDebugBundle({
        name: 'too many records',
        mode: 'derived',
        scenario: sampleRun().scenario,
        run: sampleRun(),
        artifacts: Array.from({ length: 32 }, (_, index) => ({
          fileName: `c${index}.wasm`,
          sha256: String(index).padStart(64, '0'),
          bytes: tinyWasm(),
          requiredProtocol: 30,
        })),
      }),
    /16 artifacts|digest|WASM/i,
  );

  const run = sampleRun();
  const evidence = createDebugBundle({
    name: 'evidence only',
    mode: 'evidence-only',
    run,
    scenario: run.scenario,
  });
  const parsed = parseDebugBundle(JSON.parse(JSON.stringify(evidence)));
  assert.equal(parsed.manifest.mode, 'evidence-only');
  assert.equal(previewDebugBundle(parsed).replayable, false);
  const result = compareReplayExpectation(parsed, run);
  assert.equal(result.matched, false);
  assert.equal(result.firstDivergence?.check, 'mode');
});

test('replay expectation compares failure location, layer, error code and selected state predicates', () => {
  const run = sampleRun();
  const bundle: DebugBundleV1 = parseDebugBundle(
    JSON.parse(
      JSON.stringify(
        createDebugBundle({
          name: 'replayable derived',
          mode: 'derived',
          run,
          scenario: run.scenario,
          statePredicates: [{ stepId: 'deposit', field: 'storage', value: [{ key: 'balance', before: '100', after: '99' }] }],
        }),
      ),
    ),
  );
  const matched = compareReplayExpectation(bundle, structuredClone(run));
  assert.equal(matched.matched, true);
  assert.ok(matched.checks.length >= 4);
  const changed = structuredClone(run);
  changed.entries[0]!.errorInfo = {
    domain: 'contract',
    code: 'Error(Contract, #2)',
    contractCode: 2,
    message: 'Contract rejected · ZeroAmount (#2).',
    next: 'Review the input.',
  } as never;
  changed.entries[0]!.storage = [{ key: 'balance', before: '100', after: '100' }];
  const divergent = compareReplayExpectation(bundle, changed);
  assert.equal(divergent.matched, false);
  assert.ok(divergent.firstDivergence);
  assert.match(divergent.firstDivergence!.check, /failure\.code|predicate/);
});

test('offline bundles require a matching report, capture and complete dependencies', () => {
  const run = sampleRun();
  const fixture = parseFixture(JSON.parse(readFileSync('fixtures/examples/add-sum.fixture.json', 'utf8')));
  const input = { mode: 'replayable' as const, name: 'Replay', run, scenario: run.scenario };
  assert.throws(() => createDebugBundle(input), /requires a captured fixture/i);
  assert.throws(() => createDebugBundle({ ...input, fixture }), /does not match/i);
  run.setup = fixture.setup;
  run.scenario = fixture.scenario;
  run.origin = {
    mode: 'captured-observations', source: 'fixture', liveSourceReachable: false,
    fixtureId: fixture.id, fixtureHash: 'a'.repeat(64),
  };
  const matched = { ...input, run, fixture, scenario: fixture.scenario };
  assert.throws(() => createDebugBundle(matched), /captured state pinned/i);
  run.origin.fixtureHash = fixture.contentHash;
  run.protocol = fixture.capture.protocol;
  run.authorizationMode = 'trusted-local';
  assert.throws(() => createDebugBundle(matched), /missing required captured WASM/i);
});

test('large ledger metadata survives debug bundle export without relaxing the log limit', () => {
  const { contentHash: _, ...body } = parseFixture(JSON.parse(readFileSync('fixtures/examples/add-sum.fixture.json', 'utf8')));
  const metadata = Buffer.alloc(1250000, 1).toString('base64');
  for (const obs of body.observations) {
    if (obs.kind !== 'rpc') continue;
    if (obs.method === 'getLatestLedger') (obs.result as { metadataXdr: string }).metadataXdr = metadata;
    if (obs.method === 'getLedgers') {
      for (const ledger of (obs.result as { ledgers: Array<{ metadataXdr: string }> }).ledgers)
        ledger.metadataXdr = metadata;
    }
  }
  const fixture = sealFixture(body);
  const run = sampleRun({
    setup: fixture.setup,
    scenario: fixture.scenario,
    protocol: fixture.capture.protocol,
    origin: {
      mode: 'captured-observations', source: 'fixture', liveSourceReachable: false,
      fixtureId: fixture.id, fixtureHash: fixture.contentHash,
    },
  });
  const input = {
    name: 'Captured deposit', mode: 'replayable' as const, run, scenario: fixture.scenario, fixture,
    artifacts: fixture.artifacts.map(a => ({
      fileName: a.fileName, sha256: a.sha256, bytes: Buffer.from(a.wasmBase64, 'base64'),
      requiredProtocol: a.protocol ?? fixture.capture.protocol,
    })),
  };
  const bundle = parseDebugBundle(JSON.parse(JSON.stringify(createDebugBundle(input))));
  assert.equal(parseFixture(decodedRecord(bundle, 'fixture')).contentHash, fixture.contentHash);
  assert.throws(() => createDebugBundle({
    ...input, redact: false, run: { ...run, name: metadata },
  }), /Bundle string exceeds 1 MiB/);
  const rpc = fixture.observations.find(obs => obs.kind === 'rpc' && obs.method === 'getLatestLedger');
  assert.ok(rpc?.kind === 'rpc');
  const result = rpc.result as { metadataXdr: string };
  result.metadataXdr = metadata + '!';
  assert.throws(() => createDebugBundle(input), /canonical base64/);
  result.metadataXdr = 'A'.repeat(8 * 1024 * 1024 + 4);
  assert.throws(() => createDebugBundle(input), /Ledger metadata exceeds 8 MiB/);
});
