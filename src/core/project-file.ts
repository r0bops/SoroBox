import type { Environment, LabRun, Scenario } from './lab-types.js';
import type { ContractRecord, ContractVersionRecord } from './revisions.js';
import type { SuiteDefinition } from './suite.js';

// Shared by the browser and the private server. Never deserialize a database,
// a worker identity or an executable action from a project file.
export const PROJECT_LIMIT = 32 * 1024 * 1024;
// Reserved server scope, deliberately outside the UUID namespace of user projects.
export const DEMO_SCOPE = 'demo';
export const projectIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const localCollections = ['entries', 'metadata', 'scenarios', 'previews'] as const;
export type LocalProject = Record<(typeof localCollections)[number], unknown[]>;
export interface PlaygroundProject {
  contracts: { fileName: string; sha256: string; wasm: string }[];
  environments: Environment[];
  scenarios: Scenario[];
  reports: LabRun[];
  fixtures?: unknown[];
  collections?: unknown[];
  registry?: {
    contracts: ContractRecord[];
    versions: ContractVersionRecord[];
    suites?: SuiteDefinition[];
    scenarioRevisions?: Scenario[];
  };
}
// Names are display labels, never paths. The optional field keeps v1 backups readable.
export interface ProjectAttachment {
  name: string;
  added: number;
  base64: string;
  sha256: string;
}
export function validFileName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length <= 255 &&
    !!name.trim() &&
    !/^(\.|\.\.)$/.test(name.trim()) &&
    !/[\/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)
  );
}

export interface ProjectFile {
  format: 'sorobox';
  version: 1;
  name: string;
  savedAt: string;
  local: LocalProject;
  files?: ProjectAttachment[];
  playground?: PlaygroundProject;
}

export function assertProject(valid: unknown, message = 'Invalid SoroBox project file.'): asserts valid {
  if (!valid) throw Error(message);
}
const str = (s: unknown, limit = 256) => typeof s === 'string' && s.length <= limit;
function records<T>(value: T[], limit: number) {
  assertProject(
    Array.isArray(value) &&
      value.length <= limit &&
      value.every((item) => item && typeof item === 'object' && !Array.isArray(item)),
  );
  return value;
}

export function parseProject(text: string): ProjectFile {
  assertProject(
    new TextEncoder().encode(text).length <= PROJECT_LIMIT,
    'Project files are limited to 32 MiB.',
  );
  const file = JSON.parse(text) as ProjectFile;
  assertProject(file?.format === 'sorobox' && file.version === 1, 'Choose a SoroBox version 1 project file.');
  assertProject(
    typeof file.name === 'string' &&
      file.name.trim() &&
      file.name.length <= 30 &&
      !/[\x00-\x1f]/.test(file.name) &&
      str(file.savedAt) &&
      Number.isFinite(Date.parse(file.savedAt)),
  );
  let count = 0;
  function visit(v: unknown, depth: number) {
    assertProject(++count <= 350000 && depth <= 70, 'Project data exceeds the nesting or object limit.');
    if (typeof v === 'number') assertProject(Number.isFinite(v));
    if (v && typeof v === 'object') {
      for (const [key, child] of Object.entries(v)) {
        assertProject(key !== '__proto__' && key !== 'prototype' && key !== 'constructor');
        visit(child, depth + 1);
      }
    }
  }
  visit(file, 0);
  const local = file.local;
  assertProject(local && typeof local === 'object');
  for (const key of localCollections) records(local[key], 5000);
  for (const item of local.entries as { name: string; kind: string; value: string }[])
    assertProject(
      str(item.name) &&
        str(item.value) &&
        ['Variable', 'Actor', 'Environment', 'Reference'].includes(item.kind),
    );
  for (const item of local.metadata as {
    name: string;
    hash: string;
    protocol: number;
    functions: string[];
  }[])
    assertProject(
      str(item.name, 512) &&
        str(item.hash) &&
        /^[a-f0-9]{64}$/.test(item.hash) &&
        Number.isInteger(item.protocol) &&
        Array.isArray(item.functions) &&
        item.functions.every((f) => str(f, 512)),
    );
  const operations = [
    'statebox.get',
    'statebox.set',
    'statebox.add',
    'simulate.set',
    'assert.eq',
    'oracle.put',
    'consumer.eligible',
    'expect.rejection',
  ];
  for (const item of local.scenarios as {
    name: string;
    id: string;
    steps: { operation: string; argument?: string }[];
  }[]) {
    assertProject(str(item.name) && str(item.id) && projectIdPattern.test(item.id));
    for (const step of records(item.steps, 5000)) {
      assertProject(operations.includes(step.operation));
      if (step.argument !== undefined)
        assertProject(
          str(step.argument, 20) && /^\d+$/.test(step.argument) && BigInt(step.argument) < 2n ** 64n,
        );
    }
  }
  for (const item of local.previews as { name: string; time: string; createdAt?: string; steps: string[] }[])
    assertProject(
      str(item.name) &&
        str(item.time) &&
        (item.createdAt === undefined || str(item.createdAt)) &&
        Array.isArray(item.steps) &&
        item.steps.every((line) => str(line, 1024)),
    );
  if (file.files !== undefined) {
    for (const item of records(file.files, 500)) {
      assertProject(
        validFileName(item.name) &&
          Number.isSafeInteger(item.added) &&
          item.added >= 0 &&
          item.added <= 8640000000000000 &&
          str(item.sha256) &&
          /^[0-9a-f]{64}$/.test(item.sha256) &&
          str(item.base64, PROJECT_LIMIT) &&
          item.base64.length % 4 === 0 &&
          /^[A-Za-z0-9+/]*={0,2}$/.test(item.base64),
        'Invalid project attachment.',
      );
    }
  }
  const pg = file.playground;
  if (pg !== undefined) {
    for (const c of records(pg.contracts, 128))
      assertProject(
        str(c.fileName, 120) &&
          str(c.sha256) &&
          /^[a-f0-9]{64}$/.test(c.sha256) &&
          str(c.wasm, 1398104) &&
          c.wasm.length,
      );
    records(pg.environments, 500);
    records(pg.scenarios, 500);
    records(pg.reports, 1000);
    if (pg.fixtures !== undefined && (!Array.isArray(pg.fixtures) || pg.fixtures.length > 100))
      assertProject(false, 'Too many fixtures in project file.');
    if (pg.collections !== undefined && (!Array.isArray(pg.collections) || pg.collections.length > 50))
      assertProject(false, 'Too many collections in project file.');
    if (pg.registry !== undefined) {
      assertProject(pg.registry && typeof pg.registry === 'object' && !Array.isArray(pg.registry), 'Invalid project registry.');
      records(pg.registry.contracts, 256);
      records(pg.registry.versions, 1024);
      if (pg.registry.scenarioRevisions !== undefined) records(pg.registry.scenarioRevisions, 1024);
      if (pg.registry.suites !== undefined) records(pg.registry.suites, 128);
      for (const c of pg.registry.contracts)
        assertProject(
          str(c.id, 64) && str(c.name, 80) && Number.isSafeInteger(c.revision) && c.revision > 0,
          'Invalid contract record in project file.',
        );
      for (const v of pg.registry.versions)
        assertProject(
          str(v.id, 64) &&
            str(v.contractId, 64) &&
            v.artifactPin &&
            str(v.artifactPin.artifactId, 80) &&
            str(v.artifactPin.sha256, 64),
          'Invalid contract version in project file.',
        );
    }
  }
  const printable = JSON.stringify([
    file.name,
    local,
    pg?.environments,
    pg?.scenarios,
    pg?.reports,
    pg?.collections,
    pg?.contracts.map((c) => c.fileName),
    pg?.registry,
  ]);
  assertProject(
    !/S[A-Z2-7]{55}/.test(printable),
    'Remove secret keys from the project before sharing or restoring.',
  );
  return file;
}
