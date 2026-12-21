import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { StrKey } from '@stellar/stellar-sdk';
import { PlaygroundError } from './playground-errors.js';

export const COLLECTION_FORMAT = 'sorobox-collection' as const;
export const COLLECTION_VERSION = 1 as const;
export const COLLECTION_LIMITS = {
  bytes: 256 * 1024,
  artifacts: 32,
  scenarios: 16,
  variables: 64,
  actors: 32,
  operations: 128,
  dependencies: 32,
} as const;

export const TRUSTED_OPERATIONS = [
  'sandbox.fund-native',
  'contract.deploy',
  'contract.read',
  'contract.simulate',
  'contract.apply',
  'contract.assert',
  'contract.advance',
  'oracle.put',
  'consumer.eligible',
  'escrow.initialize',
  'escrow.fund',
  'escrow.mark-complete',
  'escrow.approve',
  'escrow.release',
  'escrow.assert-balance',
  'expect.rejection',
] as const;
export type TrustedOperation = (typeof TRUSTED_OPERATIONS)[number];

export type { CollectionDefinition, InstalledCollection } from './collection-types.js';
import { COLLECTION_NETWORK, type CollectionDefinition, type InstalledCollection } from './collection-types.js';

function fail(code: string, message: string, next: string): never {
  throw new PlaygroundError(code, 422, message, next);
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function text(value: unknown, label: string, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    fail('INVALID_COLLECTION', `${label} must be a non-empty string up to ${max} characters.`, 'Fix the collection manifest and reinstall.');
  return value;
}
function stringArray(value: unknown, label: string, max: number): string[] {
  if (!Array.isArray(value) || value.length > max || !value.every((item) => typeof item === 'string' && item.length <= 128))
    fail('INVALID_COLLECTION', `${label} must be an array of up to ${max} short strings.`, 'Fix the collection manifest.');
  return value as string[];
}

export function hashCollection(definition: CollectionDefinition): string {
  return createHash('sha256').update(canonical(definition)).digest('hex');
}
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return (
    '{' +
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => JSON.stringify(key) + ':' + canonical(item))
      .join(',') +
    '}'
  );
}

export function parseCollection(raw: unknown): CollectionDefinition {
  if (!record(raw)) fail('INVALID_COLLECTION', 'Collection manifest must be an object.', 'Use a versioned SoroBox collection.');
  const serialized = JSON.stringify(raw);
  if (Buffer.byteLength(serialized) > COLLECTION_LIMITS.bytes)
    fail('INVALID_COLLECTION', 'Collection manifest exceeds 256 KiB.', 'Trim the manifest.');
  const secrets = serialized.match(/S[A-Z2-7]{55}/g) ?? [];
  if (secrets.some((seed) => StrKey.isValidEd25519SecretSeed(seed)))
    fail('INVALID_COLLECTION', 'Remove secret keys from collections.', 'Collections hold public metadata only.');
  if (raw.format !== COLLECTION_FORMAT || raw.version !== COLLECTION_VERSION)
    fail('UNSUPPORTED_COLLECTION_VERSION', 'Unsupported collection format or version.', 'Install a version 1 sorobox-collection.');
  if (!record(raw.attribution))
    fail('INVALID_COLLECTION', 'Collection attribution is required.', 'Credit the upstream project and license.');
  const network = raw.network;
  if (
    !record(network) ||
    network.name !== COLLECTION_NETWORK.name ||
    network.passphrase !== COLLECTION_NETWORK.passphrase ||
    network.rpcUrl !== COLLECTION_NETWORK.rpcUrl
  )
    fail(
      'UNSUPPORTED_COLLECTION_NETWORK',
      'Collection network does not match the approved pinned testnet identity.',
      'Reject network changes; use only the pinned Stellar testnet configuration.',
    );
  const operations = stringArray(raw.operations, 'operations', COLLECTION_LIMITS.operations);
  const unknown = operations.filter((op) => !(TRUSTED_OPERATIONS as readonly string[]).includes(op));
  if (unknown.length)
    fail(
      'UNKNOWN_COLLECTION_OPERATION',
      `Collection references unregistered operation(s): ${unknown.join(', ')}.`,
      'Resolve executable handlers only in trusted application code and remove unknown identifiers.',
    );
  if (!Array.isArray(raw.artifacts) || !raw.artifacts.length || raw.artifacts.length > COLLECTION_LIMITS.artifacts)
    fail('INVALID_COLLECTION', 'Collection must pin 1–32 artifacts.', 'Add pinned artifact digests.');
  const artifactIds = new Set<string>();
  const artifacts = raw.artifacts.map((item) => {
    if (!record(item)) fail('INVALID_COLLECTION', 'Invalid artifact entry.', 'Fix the manifest.');
    const id = text(item.id, 'artifact.id', 64);
    if (artifactIds.has(id)) fail('INVALID_COLLECTION', `Duplicate artifact ID ${id}.`, 'Use unique IDs.');
    artifactIds.add(id);
    if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256))
      fail('INVALID_COLLECTION', `Artifact ${id} needs a SHA-256 digest.`, 'Pin exact WASM bytes.');
    if (item.kind !== 'original' && item.kind !== 'local-fixture')
      fail('INVALID_COLLECTION', `Artifact ${id} has an invalid kind.`, 'Label original or local-fixture.');
    return {
      id,
      fileName: text(item.fileName, 'artifact.fileName', 120),
      sha256: item.sha256,
      ...(typeof item.protocol === 'number' ? { protocol: item.protocol } : {}),
      kind: item.kind as 'original' | 'local-fixture',
    };
  });
  if (!Array.isArray(raw.abi) || raw.abi.length > COLLECTION_LIMITS.artifacts)
    fail('INVALID_COLLECTION', 'Invalid ABI list.', 'Pin the inspected ABI summary.');
  const abi = raw.abi.map((entry) => {
    if (!record(entry) || typeof entry.artifact !== 'string' || !artifactIds.has(entry.artifact))
      fail('INVALID_COLLECTION', 'ABI entry references an unknown artifact.', 'Reference a pinned artifact ID.');
    return {
      artifact: entry.artifact,
      functions: stringArray(entry.functions, 'abi.functions', 128),
      ...(entry.hostCallbacks === undefined
        ? {}
        : { hostCallbacks: stringArray(entry.hostCallbacks, 'abi.hostCallbacks', 16) }),
    };
  });
  if (!Array.isArray(raw.variables) || raw.variables.length > COLLECTION_LIMITS.variables)
    fail('INVALID_COLLECTION', 'Invalid variables list.', 'Fix the manifest.');
  const variableIds = new Set<string>();
  const variables = raw.variables.map((item) => {
    if (!record(item)) fail('INVALID_COLLECTION', 'Invalid variable.', 'Fix the manifest.');
    const id = text(item.id, 'variable.id', 64);
    if (variableIds.has(id)) fail('INVALID_COLLECTION', `Duplicate variable ${id}.`, 'Use unique variable IDs.');
    variableIds.add(id);
    const type = text(item.type, 'variable.type', 64);
    if (!['u32', 'u64', 'i128', 'bool', 'string', 'symbol', 'address', 'bps'].includes(type))
      fail('INVALID_COLLECTION', `Unsupported variable type ${type}.`, 'Use a typed variable from the allowlist.');
    return {
      id,
      label: text(item.label, 'variable.label', 120),
      type,
      ...(item.default !== undefined ? { default: String(item.default).slice(0, 128) } : {}),
      ...(item.min !== undefined ? { min: String(item.min).slice(0, 128) } : {}),
      ...(item.max !== undefined ? { max: String(item.max).slice(0, 128) } : {}),
      description: text(item.description, 'variable.description', 300),
    };
  });
  if (!Array.isArray(raw.actors) || raw.actors.length > COLLECTION_LIMITS.actors)
    fail('INVALID_COLLECTION', 'Invalid actors list.', 'Fix the manifest.');
  const actors = raw.actors.map((item) => {
    if (!record(item)) fail('INVALID_COLLECTION', 'Invalid actor.', 'Fix the manifest.');
    return {
      id: text(item.id, 'actor.id', 64),
      name: text(item.name, 'actor.name', 64),
      role: text(item.role, 'actor.role', 120),
      ...(item.xlm !== undefined ? { xlm: String(item.xlm).slice(0, 32) } : {}),
    };
  });
  if (!Array.isArray(raw.dependencies) || raw.dependencies.length > COLLECTION_LIMITS.dependencies)
    fail('INVALID_COLLECTION', 'Invalid dependencies list.', 'Fix the manifest.');
  const dependencies = raw.dependencies.map((item) => {
    if (!record(item)) fail('INVALID_COLLECTION', 'Invalid dependency.', 'Fix the manifest.');
    if (item.kind !== 'artifact' && item.kind !== 'runtime')
      fail('INVALID_COLLECTION', 'Dependency kind must be artifact or runtime.', 'Fix the manifest.');
    if (item.sha256 !== undefined && (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)))
      fail('INVALID_COLLECTION', 'Invalid dependency digest.', 'Fix the manifest.');
    return {
      id: text(item.id, 'dependency.id', 64),
      kind: item.kind as 'artifact' | 'runtime',
      ...(item.sha256 ? { sha256: item.sha256 } : {}),
      ...(item.versionRange ? { versionRange: String(item.versionRange).slice(0, 64) } : {}),
      ...(item.note ? { note: String(item.note).slice(0, 200) } : {}),
    };
  });
  if (!Array.isArray(raw.modes) || !raw.modes.length || !raw.modes.every((m) => ['private-fixture', 'read-only-testnet', 'public-testnet-disabled'].includes(String(m))))
    fail('INVALID_COLLECTION', 'Collection modes are invalid.', 'Declare supported environment modes.');
  if (!Array.isArray(raw.scenarios) || !raw.scenarios.length || raw.scenarios.length > COLLECTION_LIMITS.scenarios)
    fail('INVALID_COLLECTION', 'Collection must include 1–16 scenarios.', 'Add declarative scenario references.');
  const scenarioIds = new Set<string>();
  const scenarios = raw.scenarios.map((item) => {
    if (!record(item)) fail('INVALID_COLLECTION', 'Invalid scenario.', 'Fix the manifest.');
    const id = text(item.id, 'scenario.id', 64);
    if (scenarioIds.has(id)) fail('INVALID_COLLECTION', `Duplicate scenario ${id}.`, 'Use unique scenario IDs.');
    scenarioIds.add(id);
    const vars = stringArray(item.variables, 'scenario.variables', COLLECTION_LIMITS.variables);
    for (const v of vars)
      if (!variableIds.has(v)) fail('INVALID_COLLECTION', `Scenario ${id} references unknown variable ${v}.`, 'Declare the variable.');
    if (!Array.isArray(item.assertions) || item.assertions.length > 64)
      fail('INVALID_COLLECTION', `Scenario ${id} has invalid assertions.`, 'Fix assertions.');
    const presetRef = text(item.presetRef, 'scenario.presetRef', 64);
    if (!/^[a-z0-9-]+$/.test(presetRef))
      fail('INVALID_COLLECTION', 'Scenario presetRef must resolve to a trusted handler ID.', 'Use a registered preset reference.');
    return {
      id,
      name: text(item.name, 'scenario.name', 120),
      presetRef,
      variables: vars,
      assertions: item.assertions.map((a) => {
        if (!record(a) || typeof a.step !== 'string' || !['eq', 'gte', 'lte', 'gt', 'lt'].includes(String(a.operator)))
          fail('INVALID_COLLECTION', `Scenario ${id} has an invalid assertion.`, 'Fix the assertion.');
        return {
          step: a.step,
          operator: a.operator as 'eq' | 'gte' | 'lte' | 'gt' | 'lt',
          ...(a.value !== undefined ? { value: a.value } : {}),
        };
      }),
      ...(item.requiresApproval === true ? { requiresApproval: true } : {}),
    };
  });
  return {
    format: COLLECTION_FORMAT,
    version: COLLECTION_VERSION,
    id: text(raw.id, 'id', 64),
    name: text(raw.name, 'name', 120),
    collectionVersion: text(raw.collectionVersion, 'collectionVersion', 32),
    attribution: {
      source: text(raw.attribution.source, 'attribution.source', 200),
      license: text(raw.attribution.license, 'attribution.license', 120),
      ...(raw.attribution.upstream ? { upstream: String(raw.attribution.upstream).slice(0, 300) } : {}),
    },
    description: text(raw.description, 'description', 500),
    network: COLLECTION_NETWORK,
    modes: raw.modes as CollectionDefinition['modes'],
    artifacts,
    abi,
    variables,
    actors,
    dependencies,
    operations: operations as TrustedOperation[],
    scenarios,
  };
}

export function loadBundledCollections(root = process.cwd()): CollectionDefinition[] {
  const definitions: CollectionDefinition[] = [];
  for (const id of ['reflector', 'trustless-work', 'blend', 'soroswap', 'aquarius', 'defindex', 'openzeppelin', 'stellar-asset-contracts']) {
    const path = resolve(root, 'collections', `${id}.json`);
    if (!existsSync(path)) continue;
    const size = readFileSync(path);
    if (size.length > COLLECTION_LIMITS.bytes)
      fail('INVALID_COLLECTION', `Bundled collection ${id} is too large.`, 'Fix the bundled manifest.');
    const parsed = parseCollection(JSON.parse(size.toString('utf8')));
    if (parsed.id !== id)
      fail('INVALID_COLLECTION', `Bundled collection ${id} has mismatched id ${parsed.id}.`, 'Fix the bundled manifest.');
    definitions.push(parsed);
  }
  return definitions;
}

export function loadBundledCollection(id: string, root = process.cwd()): CollectionDefinition {
  const definition = loadBundledCollections(root).find((item) => item.id === id);
  if (!definition)
    fail(
      'COLLECTION_NOT_FOUND',
      `Collection "${id}" is not in the bundled catalog.`,
      'Choose a bundled collection from the Integrations catalog.',
    );
  return definition;
}

export function collectionDiff(installed: InstalledCollection, incoming: CollectionDefinition) {
  const current = installed.definition;
  const added = (a: string[], b: string[]) => b.filter((item) => !a.includes(item));
  const removed = (a: string[], b: string[]) => a.filter((item) => !b.includes(item));
  const hashChanged = hashCollection(current) !== hashCollection(incoming);
  return {
    collectionId: incoming.id,
    installedVersion: installed.collectionVersion,
    incomingVersion: incoming.collectionVersion,
    versionChanged: installed.collectionVersion !== incoming.collectionVersion,
    edited: installed.edited,
    changed: hashChanged,
    addedScenarios: added(current.scenarios.map((s) => s.id), incoming.scenarios.map((s) => s.id)),
    removedScenarios: removed(current.scenarios.map((s) => s.id), incoming.scenarios.map((s) => s.id)),
    addedVariables: added(current.variables.map((v) => v.id), incoming.variables.map((v) => v.id)),
    removedVariables: removed(current.variables.map((v) => v.id), incoming.variables.map((v) => v.id)),
    addedArtifacts: added(current.artifacts.map((a) => a.sha256), incoming.artifacts.map((a) => a.sha256)),
    removedArtifacts: removed(current.artifacts.map((a) => a.sha256), incoming.artifacts.map((a) => a.sha256)),
  };
}
