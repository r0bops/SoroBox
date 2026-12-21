import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { createDebugBundle } from '../core/debug-bundle.js';
import { parseJUnitCounts, reportFromRun } from '../core/reports.js';
import { discoverCargoWorkspace } from '../core/rust-project.js';
import type { LabRun } from '../core/lab-types.js';

const cli = resolve('dist/cli/main.js');

function run(args: string[], env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function minimalRun(): LabRun {
  return {
    id: 'lab-' + 'a'.repeat(32),
    launchId: 'launch',
    revision: 1,
    name: 'Synthetic failing <case>',
    state: 'failed',
    started: new Date().toISOString(),
    expires: new Date().toISOString(),
    finished: new Date().toISOString(),
    cleanup: 'Complete',
    protocol: 30,
    backend: '0.9.5',
    authorizationMode: 'trusted-local',
    setup: {
      environment: { id: 'env', name: 'Env', actors: [{ name: 'Alice', address: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7', xlm: '1000' }] },
      artifactId: 'art_' + 'a'.repeat(64),
      file: 'vault.wasm',
      deployer: 'Alice',
      constructorArgs: [],
    },
    entries: [
      {
        step: { id: 'deposit', kind: 'apply', actor: 'Alice', fn: 'deposit', args: [] },
        at: new Date().toISOString(),
        duration: 3,
        error: 'Contract rejected <bad> & "quotes"',
        errorInfo: { domain: 'contract', code: 'Error(Contract, #1)', message: 'Contract rejected' },
      },
    ],
    logs: [],
  };
}

function tempProject() {
  const dir = mkdtempSync(join(tmpdir(), 'sorobox-cli-test-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('CLI help documents commands and exit codes', () => {
  const result = run(['help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /sorobox init/);
  assert.match(result.stdout, /Exit codes/);
  assert.match(result.stdout, /130/);
  assert.match(result.stdout, /sorobox bundle replay/);
});

test('CLI init never overwrites and report conversion retains the input verdict', () => {
  const { dir, cleanup } = tempProject();
  try {
    const init = run(['init', '--root', dir, '--name', 'cli-demo']);
    assert.equal(init.status, 0, init.stderr);
    const manifest = readFileSync(join(dir, 'sorobox.json'), 'utf8');
    assert.match(manifest, /sorobox-manifest/);
    const second = run(['init', '--root', dir]);
    assert.equal(second.status, 2);
    const parsed = JSON.parse(second.stdout) as { error: { code: string } };
    assert.equal(parsed.error.code, 'MANIFEST_EXISTS');
    assert.equal(readFileSync(join(dir, 'sorobox.json'), 'utf8'), manifest);
  } finally {
    cleanup();
  }
  const reportDir = tempProject();
  try {
    const runReport = reportFromRun({ run: minimalRun(), name: 'Failing <label> & "quotes"' });
    assert.equal(runReport.verdict, 'failed');
    const input = join(reportDir.dir, 'result.json');
    writeFileSync(input, JSON.stringify(runReport));
    const out = join(reportDir.dir, 'result.xml');
    const convert = run(['report', input, '--format', 'junit', '--out', out]);
    assert.equal(convert.status, 0, convert.stderr);
    assert.equal(convert.stdout, '');
    const xml = readFileSync(out, 'utf8');
    const counts = parseJUnitCounts(xml);
    assert.equal(counts.tests, 1);
    assert.equal(counts.failures, 1);
    assert.ok(xml.includes('&lt;bad&gt; &amp; &quot;quotes&quot;'));
    assert.ok(!xml.includes('<bad>'));
    // Conversion success does not hide the original verdict and does not rewrite the input.
    assert.equal(JSON.parse(readFileSync(input, 'utf8')).verdict, 'failed');
    const badFormat = run(['report', input, '--format', 'yaml']);
    assert.equal(badFormat.status, 2);
    const invalid = run(['report', join(reportDir.dir, 'missing.json')]);
    assert.notEqual(invalid.status, 0);
  } finally {
    reportDir.cleanup();
  }
});

test('CLI test fails closed on invalid manifest, digest mismatch and missing scenario pins', () => {
  const { dir, cleanup } = tempProject();
  try {
    const badManifest = run(['test', '--root', dir]);
    assert.equal(badManifest.status, 2);
    assert.match(badManifest.stdout, /MANIFEST_NOT_FOUND|INVALID_MANIFEST/);
    writeFileSync(join(dir, 'sorobox.json'), '{"format":"sorobox-manifest","version":7}');
    const future = run(['test', '--root', dir]);
    assert.equal(future.status, 2);
    assert.match(future.stdout, /UNSUPPORTED_MANIFEST_VERSION/);
    // Valid manifest with a pinned suite whose digest does not match the file.
    mkdirSync(join(dir, 'fixtures'), { recursive: true });
    writeFileSync(join(dir, 'fixtures/suite.json'), '{"format":"sorobox-suite","version":1,"id":"x","revision":1,"name":"X","entries":[]}');
    writeFileSync(
      join(dir, 'sorobox.json'),
      JSON.stringify({
        format: 'sorobox-manifest',
        version: 1,
        name: 'bad-pin',
        contracts: {},
        suites: [{ id: 'x', path: 'fixtures/suite.json', sha256: 'a'.repeat(64) }],
        fixtures: [],
        scenarios: [],
        backend: { offline: true, protocol: 30 },
        policy: { version: 1 },
      }),
    );
    const mismatch = run(['test', '--root', dir, '--suite', 'x']);
    assert.equal(mismatch.status, 2);
    assert.match(mismatch.stdout, /DIGEST_MISMATCH|digest mismatch/i);
    // Manifest path traversal is rejected.
    writeFileSync(join(dir, 'sorobox.json'), readFileSync(join(dir, 'sorobox.json'), 'utf8').replace('fixtures/suite.json', '../escape.json'));
    const escape = run(['test', '--root', dir, '--suite', 'x']);
    assert.equal(escape.status, 2);
    assert.match(escape.stdout, /INVALID_MANIFEST|traversal|path/i);
  } finally {
    cleanup();
  }
});

test('CLI build requires reviewed trust, builds bytes-identically and registers only changed versions', () => {
  const { dir, cleanup } = tempProject();
  try {
    const workspace = join(dir, 'project space Ω');
    mkdirSync(workspace, { recursive: true });
    // Copy the fast fixture workspace.
    spawnSync('cp', ['-r', resolve('fixtures/rust-project') + '/.', workspace], { encoding: 'utf8' });
    const manifest = {
      format: 'sorobox-manifest',
      version: 1,
      name: 'rust-cli',
      contracts: { alpha: { name: 'alpha', crate: 'alpha-fixture', versions: {} } },
      scenarios: [],
      suites: [],
      fixtures: [],
      backend: { offline: true, protocol: 30 },
      policy: { version: 1 },
    };
    writeFileSync(join(workspace, 'sorobox.json'), JSON.stringify(manifest, null, 2));
    const env = { SOROBOX_TRUST_STORE: join(dir, 'trust.json'), SOROBOX_DATA_DIR: join(dir, 'data') };
    const digest = discoverCargoWorkspace(workspace).configurationDigest;
    const untrusted = run(['build', '--root', workspace, '--contract', 'alpha', '--json'], env);
    assert.equal(untrusted.status, 2, untrusted.stderr);
    const review = JSON.parse(untrusted.stdout) as { state: string; code: string; review: { configurationDigest: string; files: unknown[] }; next?: string };
    assert.equal(review.state, 'untrusted');
    assert.equal(review.code, 'UNTRUSTED_PROJECT');
    assert.equal(review.review.configurationDigest, digest);
    assert.ok(review.review.files.length >= 3);
    const wrongApprove = run(['build', '--root', workspace, '--contract', 'alpha', '--approve', 'f'.repeat(64)], env);
    assert.equal(wrongApprove.status, 2);
    assert.match(wrongApprove.stdout, /CONFIGURATION_CHANGED/);
    const target = join(dir, 'target');
    const first = run(
      ['build', '--root', workspace, '--contract', 'alpha', '--approve', digest, '--data', env.SOROBOX_DATA_DIR, '--target-dir', target, '--json'],
      env,
    );
    assert.equal(first.status, 0, first.stderr + first.stdout);
    const firstBody = JSON.parse(first.stdout) as {
      state: string;
      changed: boolean;
      wasm: { sha256: string; bytes: number };
      diagnostics: unknown[];
    };
    assert.equal(firstBody.state, 'ok');
    assert.equal(firstBody.changed, true);
    assert.match(firstBody.wasm.sha256, /^[a-f0-9]{64}$/);
    const second = run(
      ['build', '--root', workspace, '--contract', 'alpha', '--approve', digest, '--data', env.SOROBOX_DATA_DIR, '--target-dir', target, '--json'],
      env,
    );
    assert.equal(second.status, 0, second.stderr);
    const secondBody = JSON.parse(second.stdout) as { changed: boolean; wasm: { sha256: string } };
    assert.equal(secondBody.wasm.sha256, firstBody.wasm.sha256);
    assert.equal(secondBody.changed, false);
    // A plain cdylib is not a Soroban contract: registration rejects it with a useful reason.
    const registerPlain = run(
      ['build', '--root', workspace, '--contract', 'alpha', '--approve', digest, '--data', env.SOROBOX_DATA_DIR, '--target-dir', target, '--json', '--register'],
      env,
    );
    assert.equal(registerPlain.status, 1);
    assert.match(registerPlain.stdout, /INVALID_ARTIFACT|Soroban/i);
    // Missing toolchain reports an infrastructure exit code.
    const missing = run(
      ['build', '--root', workspace, '--contract', 'alpha', '--approve', digest, '--data', env.SOROBOX_DATA_DIR, '--target-dir', target, '--cargo', join(dir, 'no-cargo'), '--json'],
      env,
    );
    assert.equal(missing.status, 3, missing.stderr);
    assert.match(missing.stdout, /MISSING_TOOLCHAIN/);
  } finally {
    cleanup();
  }
});

test('CLI bundle preview validates redacted bundles and rejects tampering', () => {
  const { dir, cleanup } = tempProject();
  try {
    const bundle = createDebugBundle({
      name: 'Preview test',
      mode: 'evidence-only',
      run: minimalRun(),
    });
    const path = join(dir, 'bundle.json');
    writeFileSync(path, JSON.stringify(bundle));
    const preview = run(['bundle', 'preview', path]);
    assert.equal(preview.status, 0, preview.stderr);
    const previewBody = JSON.parse(preview.stdout) as { valid: boolean; mode: string; executesOnImport: boolean };
    assert.equal(previewBody.valid, true);
    assert.equal(previewBody.mode, 'evidence-only');
    assert.equal(previewBody.executesOnImport, false);
    const tampered = structuredClone(bundle);
    tampered.records[0]!.data = tampered.records[0]!.data.replace(/./, 'x');
    const badPath = join(dir, 'tampered.json');
    writeFileSync(badPath, JSON.stringify(tampered));
    const bad = run(['bundle', 'preview', badPath]);
    assert.equal(bad.status, 2);
    assert.match(bad.stdout, /BUNDLE_HASH_MISMATCH|hash|corrupt/i);
  } finally {
    cleanup();
  }
});

test('test and compare enforce offline execution and backend requirements before worker allocation', () => {
  const { dir, cleanup } = tempProject();
  try {
    const pin = (path: string, text: string) => {
      writeFileSync(join(dir, path), text);
      return { path, sha256: createHash('sha256').update(text).digest('hex') };
    };
    const scenario = readFileSync('fixtures/suites/deposit-scenario.sorobox.json', 'utf8');
    const suite = readFileSync('fixtures/suites/deposits.suite.json', 'utf8');
    const wasm = readFileSync('contracts/wasm/sorobox_deposit.wasm');
    const artifact = { path: 'deposit.wasm', sha256: createHash('sha256').update(wasm).digest('hex') };
    writeFileSync(join(dir, artifact.path), wasm);
    function configure(backend: object, isolation = 'fresh') {
      const text = suite.replace('"fresh"', JSON.stringify(isolation));
      writeFileSync(join(dir, 'sorobox.json'), JSON.stringify({
        format: 'sorobox-manifest', version: 1, name: 'offline-checks', backend,
        contracts: { deposit: { name: 'deposit', versions: { v1: { label: 'v1', artifact } } } },
        scenarios: [{ id: JSON.parse(scenario).playground.scenarios[0].id, revision: 1, ...pin('project.json', scenario) }],
        suites: [{ id: 'deposits', revision: 1, ...pin('suite.json', text) }],
        fixtures: [], policy: { version: 1 },
      }));
    }
    const verify = (args: string[], reason: RegExp) => {
      const result = run([...args, '--root', dir, '--suite', 'deposits', '--case', 'one'], {
        SOROBOX_RELAY_TRANSPORT: 'invalid-if-worker-starts',
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stdout + result.stderr, reason);
    };
    configure({ offline: false });
    verify(['test', '--offline'], /matching offline capture/);
    verify(['compare', '--offline', '--contract', 'deposit', '--versions', 'v1', 'v1'], /matching offline capture/);
    configure({});
    verify(['test'], /matching offline capture/);
    configure({ protocol: 29, offline: false });
    verify(['test'], /Protocol 30/);
    configure({ offline: false }, 'checkpoint');
    verify(['test', '--offline'], /checkpoint isolation/i);
    // A live checkpoint suite passes capability validation and reaches the
    // intentional transport guard without contacting Docker or testnet.
    verify(['test', '--format', 'json'], /Invalid relay transport/i);
    configure({ offline: false }, 'unsupported');
    verify(['test'], /Isolation must be fresh or checkpoint/);
    configure({ authorizationMode: 'verified-signatures', offline: false });
    verify(['test'], /trusted-local/);
  } finally {
    cleanup();
  }
});
