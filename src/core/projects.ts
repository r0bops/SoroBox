import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { Lab } from './lab.js';
import type { LabRun } from './lab-types.js';
import { check } from './lab-values.js';
import {
  DEMO_SCOPE,
  PROJECT_LIMIT,
  projectIdPattern,
  type PlaygroundProject,
  type ProjectFile,
} from './project-file.js';
import { PlaygroundService, type PlaygroundServiceOptions } from './playground-service.js';
import { parseFixture } from './fixture.js';

export interface ProjectScope {
  service: PlaygroundService;
  lab: Lab;
  archives: LabRun[];
}

// Project IDs are generated here. Imported report IDs never enter the worker
// database or participate in cleanup, session recovery or receipt verification.
export class Projects {
  private readonly root: string;
  private readonly opened = new Map<string, ProjectScope>();
  private importing = false;
  constructor(private readonly options: PlaygroundServiceOptions) {
    this.root = join(options.dataDir, 'projects');
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    check(lstatSync(this.root).isDirectory(), 'Invalid projects directory.');
    this.opened.set('', this.open(options.dataDir));
  }
  private open(dataDir: string): ProjectScope {
    const path = join(dataDir, 'archives.json');
    const archives: LabRun[] = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
    const service = new PlaygroundService({ ...this.options, dataDir });
    const lab = new Lab(
      service.store,
      () => [...this.opened.values()].reduce((n, s) => n + s.lab.liveCount, 0),
      dataDir === this.options.dataDir,
      (bytes, fileName) => service.saveArtifact(bytes, fileName),
    );
    return { service, lab, archives };
  }
  list() {
    return readdirSync(this.root, { withFileTypes: true }).flatMap((entry) => {
      if (!entry.isDirectory() || !projectIdPattern.test(entry.name)) return [];
      const file = join(this.root, entry.name, 'name.txt');
      return lstatSync(file, { throwIfNoEntry: false })?.isFile()
        ? [{ id: entry.name, name: readFileSync(file, 'utf8') }]
        : [];
    });
  }
  scope(id = '') {
    const active = this.opened.get(id);
    if (active) return active;
    if (id === DEMO_SCOPE) {
      const dir = join(this.root, DEMO_SCOPE);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      check(lstatSync(dir).isDirectory(), 'Invalid demo directory.');
      const demo = this.open(dir);
      this.opened.set(id, demo);
      return demo;
    }
    check(
      projectIdPattern.test(id) && this.list().some((item) => item.id === id),
      'Project unavailable. Open a saved project from the workspace menu.',
    );
    const scope = this.open(join(this.root, id));
    this.opened.set(id, scope);
    return scope;
  }
  deleteArchive(scope: ProjectScope, index: number, started: string) {
    check(
      Number.isInteger(index) && scope.archives[index]?.started === started && typeof started === 'string',
      'Imported report changed. Refresh the page.',
    );
    const remaining = scope.archives.filter((_, i) => i !== index);
    const file = join(scope.service.store.dataDir, 'archives.json');
    const pending = file + '.' + randomUUID();
    writeFileSync(pending, JSON.stringify(remaining), { mode: 0o600, flag: 'wx' });
    renameSync(pending, file);
    scope.archives = remaining;
  }
  export(scope: ProjectScope, includeReports: boolean): PlaygroundProject {
    const { service, lab, archives } = scope;
    const state = lab.snapshot();
    const result: PlaygroundProject = {
      environments: state.environments,
      scenarios: state.scenarios,
      contracts: [],
      reports: [],
    };
    let size = Buffer.byteLength(JSON.stringify(result));
    if (includeReports) {
      const add = (report: LabRun) => {
        size += Buffer.byteLength(JSON.stringify(report));
        check(
          size <= PROJECT_LIMIT && result.reports.length < 1000,
          'Too much run history. Export without run reports.',
        );
        result.reports.push(report);
      };
      for (const h of state.history) add(lab.report(h.id));
      for (const archive of archives) add(archive);
    }
    for (const row of service.list().artifacts) {
      const { artifact, bytes } = service.store.getArtifactWithBytes(row.id);
      size += Math.ceil(bytes.length / 3) * 4;
      check(size <= PROJECT_LIMIT, 'Project exceeds 32 MiB. Try exporting without run reports.');
      result.contracts.push({
        fileName: artifact.fileName,
        sha256: artifact.sha256,
        wasm: bytes.toString('base64'),
      });
    }
    const fixtures = lab.exportFixtures();
    if (fixtures.length) {
      const serialized = JSON.stringify(fixtures);
      size += Buffer.byteLength(serialized);
      check(
        size <= PROJECT_LIMIT,
        'Project with captured fixtures exceeds 32 MiB. Export fixtures as separate files instead.',
      );
      result.fixtures = fixtures;
    }
    const collections = lab.exportCollections();
    if (collections.length) result.collections = collections;
    const registry = lab.exportRegistry();
    if (registry.contracts.length || registry.versions.length || registry.suites.length) {
      size += Buffer.byteLength(JSON.stringify(registry));
      check(
        size <= PROJECT_LIMIT,
        'Project registry exceeds 32 MiB. Export without run reports or split suites into separate files.',
      );
      result.registry = registry;
    }
    return result;
  }
  async create(file: ProjectFile) {
    check(!this.importing, 'Another project is being restored. Try again when it finishes.');
    const id = randomUUID();
    const dir = join(this.root, '.import-' + id);
    mkdirSync(dir, { mode: 0o700 });
    this.importing = true;
    try {
      const project = file.playground;
      if (project) {
        const { lab, service } = this.open(dir);
        try {
          await restoreScenarioData(project, service, lab);
          for (const report of project.reports) {
            check(
              typeof report.name === 'string' &&
                report.name.length <= 128 &&
                typeof report.started === 'string' &&
                Number.isFinite(Date.parse(report.started)) &&
                typeof report.state === 'string' &&
                report.state.length <= 32 &&
                Array.isArray(report.entries),
              'Invalid archived report.',
            );
            report.setup = lab.importSetup(report.setup);
          }
          writeFileSync(join(dir, 'archives.json'), JSON.stringify(project.reports), { mode: 0o600 });
          const fixtureIds = new Set<string>();
          for (const rawFixture of project.fixtures ?? []) {
            const fixture = parseFixture(rawFixture);
            check(!fixtureIds.has(fixture.id), 'Duplicate fixture ID in project file.');
            fixtureIds.add(fixture.id);
            lab.saveFixture(fixture);
          }
          for (const rawCollection of project.collections ?? []) {
            if (!rawCollection || typeof rawCollection !== 'object')
              throw Error('Invalid collection record in project file.');
            const record = rawCollection as import('./collections.js').InstalledCollection;
            lab.importCollection(record);
          }
        } finally {
          await lab.close();
          service.close();
        }
      }
      writeFileSync(join(dir, 'name.txt'), file.name, { mode: 0o600 });
      renameSync(dir, join(this.root, id));
      return { id, name: file.name };
    } catch (error) {
      rmSync(dir, { force: true, recursive: true });
      throw error;
    } finally {
      this.importing = false;
    }
  }
  async removeEmpty(id: string) {
    check(
      projectIdPattern.test(id) && this.list().some((item) => item.id === id),
      'Project unavailable.',
    );
    const scope = this.scope(id);
    try {
      const state = scope.lab.snapshot();
      const empty =
        scope.service.list().artifacts.length === 0 &&
        state.environments.length === 0 &&
        state.scenarios.length === 0 &&
        state.history.length === 0 &&
        (state.checkpoints?.length ?? 0) === 0 &&
        (state.fixtures?.length ?? 0) === 0 &&
        (state.collections?.installed.length ?? 0) === 0 &&
        scope.archives.length === 0;
      check(empty, 'Only an empty project can be removed.', 'CONFLICT');
    } finally {
      await scope.lab.close();
      scope.service.close();
      this.opened.delete(id);
    }
    rmSync(join(this.root, id), { recursive: true, force: true });
  }
  async close() {
    for (const { lab, service } of this.opened.values()) {
      await lab.close();
      service.close();
    }
    this.opened.clear();
  }
}

// Only restore portable contracts and plans into a fresh, isolated store.
export async function restoreScenarioData(project: PlaygroundProject, service: PlaygroundService, lab: Lab) {
  const seen = new Set<string>();
  for (const contract of project.contracts) {
    const bytes = Buffer.from(contract.wasm, 'base64');
    check(
      bytes.toString('base64') === contract.wasm &&
        !seen.has(contract.sha256) &&
        createHash('sha256').update(bytes).digest('hex') === contract.sha256,
      'Duplicate contract or WASM digest mismatch. Request a fresh project file.',
    );
    seen.add(contract.sha256);
    await service.saveArtifact(bytes, contract.fileName);
  }
  lab.restoreConfigs(project);
}
