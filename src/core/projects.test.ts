import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { Projects } from './projects.js';
import { parseProject, type ProjectFile } from './project-file.js';
import { playgroundMiddleware } from './playground-view.js';
import {
  ensureFixtures,
  fixtureBytes,
  FIXTURE_PATHS,
  makeTempDir,
  removeTempDir,
} from './playground-test-helpers.js';

const empty: ProjectFile = {
  format: 'sorobox',
  version: 1,
  name: 'Sample',
  savedAt: new Date().toISOString(),
  local: { entries: [], scenarios: [], previews: [], metadata: [] },
};

test('project attachments are optional and reject paths, misleading names and excessive counts', () => {
  const file = { name: 'notes.md', added: 0, base64: '', sha256: '0'.repeat(64) };
  const parse = (files: unknown[]) => parseProject(JSON.stringify({ ...empty, files }));
  assert.equal(parseProject(JSON.stringify(empty)).files, undefined);
  assert.deepEqual(parse([file]).files, [file]);
  for (const name of ['..', ' ', '../notes', 'a\\b', 'a\u202eb', 'a\0b'])
    assert.throws(() => parse([{ ...file, name }]), /Invalid project attachment/);
  assert.throws(() => parse([{ ...file, base64: '???=' }]), /Invalid project attachment/);
  assert.throws(() => parse(Array(501).fill(file)), /Invalid SoroBox project/);
});

test('project export and restore preserve actor IDs, scenario snapshots, artifacts and isolated histories across restarts', async (t) => {
  ensureFixtures();
  const dir = makeTempDir('projects-');
  let projects = new Projects({ dataDir: dir });
  t.after(async () => {
    await projects.close();
    removeTempDir(dir);
  });
  const { service, lab } = projects.scope();
  const { artifact } = await service.saveArtifact(fixtureBytes(FIXTURE_PATHS.statebox), 'counter.wasm');
  const cmd = (action: string, body: object) => lab.command({ action, requestId: randomUUID(), ...body });
  const { environment } = await cmd('environment', {
    environment: { name: 'Setup', actors: [{ name: 'Alice', xlm: '1000' }] },
  });
  assert(environment);
  const { scenario } = await cmd('scenario', {
    environmentId: environment.id,
    artifactId: artifact.id,
    deployer: 'Alice',
    constructorArgs: [],
    scenario: { name: 'Read', steps: [{ id: 'get', fn: 'get', actor: 'Alice', kind: 'read', args: [] }] },
  });
  assert(scenario);
  await cmd('environment', {
    id: environment.id,
    environment: { name: 'Revised', actors: [{ name: 'Alice', xlm: '20' }] },
  });
  const file = parseProject(
    JSON.stringify({ ...empty, playground: projects.export(projects.scope(), true) }),
  );
  const { id } = await projects.create(file);
  const restored = projects.scope(id);
  assert.deepEqual(restored.lab.snapshot().scenarios, lab.snapshot().scenarios);
  assert.deepEqual(restored.lab.snapshot().environments, lab.snapshot().environments);
  assert.equal(restored.lab.liveCount, 0);
  assert.notEqual(restored.lab.csrf, lab.csrf);
  await restored.lab.command({
    action: 'environment',
    requestId: randomUUID(),
    id: environment.id,
    environment: { name: 'Other', actors: [{ name: 'Alice', xlm: '1' }] },
  });
  assert.equal(lab.snapshot().environments[0]?.name, 'Revised');
  const broken = structuredClone(file);
  broken.playground!.contracts[0]!.wasm = 'AAAA';
  await assert.rejects(projects.create(broken), /digest mismatch/);
  const invalid = structuredClone(file);
  invalid.playground!.scenarios[0]!.steps[0]!.fn = 'missing';
  await assert.rejects(projects.create(invalid), /missing/);
  assert.equal(projects.list().length, 1);
  await projects.close();
  projects = new Projects({ dataDir: dir });
  assert.deepEqual(projects.scope(id).lab.snapshot().scenarios, file.playground!.scenarios);
  assert.equal(projects.scope(id).lab.snapshot().environments[0]?.name, 'Other');
  assert.deepEqual(
    projects.scope(id).service.store.getArtifactWithBytes(artifact.id).bytes,
    fixtureBytes(FIXTURE_PATHS.statebox),
  );
});

test('project import requires a current session and never falls back to another workspace', async (t) => {
  const dir = makeTempDir('project-api-');
  const projects = new Projects({ dataDir: dir });
  const handle = playgroundMiddleware(undefined, undefined, projects);
  const server = createServer((req, res) => void handle(req, res, () => res.writeHead(404).end()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.close();
    await projects.close();
    removeTempDir(dir);
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  const url = origin + '/api/playground/projects';
  const send = (token: string, project?: string) =>
    fetch(url, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        'x-sorobox-session': token,
        ...(project ? { 'x-sorobox-project': project } : {}),
      },
      body: JSON.stringify(empty),
    });
  assert.equal((await send('bad-session')).status, 403);
  const csrf = projects.scope().lab.csrf;
  const response = await send(csrf);
  assert.equal(response.status, 201);
  const { id } = (await response.json()) as { id: string };
  assert.equal((await send(csrf, id)).status, 403);
  assert.equal((await send(csrf, '../default')).status, 404);
  assert.equal(projects.list().length, 1);
  assert.throws(() => parseProject(JSON.stringify({ ...empty, version: 2 })));
  assert.throws(
    () =>
      parseProject(
        JSON.stringify({
          ...empty,
          local: {
            ...empty.local,
            entries: [{ name: 'Secret', kind: 'Variable', value: 'S' + 'A'.repeat(55) }],
          },
        }),
      ),
    /secret keys/,
  );
});

test('demo artifacts and environments survive restart outside the user project list and exports', async (t) => {
  ensureFixtures();
  const dataDir = makeTempDir('demo-');
  let projects = new Projects({ dataDir });
  t.after(async () => {
    await projects.close();
    removeTempDir(dataDir);
  });
  const demo = projects.scope('demo');
  await demo.service.saveArtifact(fixtureBytes(FIXTURE_PATHS.statebox), 'demo.wasm');
  await demo.lab.command({
    action: 'environment',
    requestId: randomUUID(),
    environment: { name: 'Example', actors: [{ name: 'Client', xlm: '1000' }] },
  });
  await projects.close();
  projects = new Projects({ dataDir });
  assert.equal(projects.scope('demo').service.list().artifacts.length, 1);
  assert.equal(projects.scope('demo').lab.snapshot().environments[0]?.name, 'Example');
  assert.deepEqual(projects.list(), []);
  assert.deepEqual(projects.export(projects.scope(), true), {
    environments: [],
    scenarios: [],
    contracts: [],
    reports: [],
  });
});
