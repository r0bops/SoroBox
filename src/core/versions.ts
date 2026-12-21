import { createHash, randomUUID } from 'node:crypto';
import { PlaygroundError } from './playground-errors.js';
import type { PlaygroundStore } from './playground-store.js';
import type { LabStore, FixtureRecordSummary } from './lab-store.js';
import type { ContractRecord, ContractVersionRecord, ProvenanceSource } from './revisions.js';
import { RESOURCE_ID_PATTERN, validateContractVersion } from './revisions.js';
import { abiFingerprintShape, abiShapeOf, compareAbi } from './abi-diff.js';
import type { Scenario } from './lab-types.js';

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function fail(code: string, message: string, next: string): never {
  throw new PlaygroundError(code, 422, message, next);
}

function contractName(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 80 || /[\x00-\x1f]|S[A-Z2-7]{55}/.test(value))
    fail('INVALID_CONTRACT', 'Choose a contract name of 1–80 characters without keys or control characters.', 'Name the logical contract.');
  return value.trim();
}

const PROVENANCE_SOURCES: ProvenanceSource[] = [
  'local-upload',
  'bundled-example',
  'testnet-import',
  'fixture-import',
  'collection-install',
  'rust-build',
  'legacy-migration',
];

export interface ContractWithVersions extends ContractRecord {
  versions: Array<
    ContractVersionRecord & {
      usage: { scenarios: number; runs: number; suites: number };
      pointerRoles: Array<'current' | 'baseline'>;
    }
  >;
  usage: { scenarios: number; runs: number; suites: number };
}

export class Versions {
  constructor(
    private readonly artifacts: PlaygroundStore,
    private readonly store: LabStore,
  ) {}

  /** Create stable initial versions for legacy artifacts without deleting anything. */
  migrateLegacy(): { migratedContracts: number; migratedVersions: number; unresolved: string[] } {
    const existing = this.store.listContracts(true);
    if (existing.length > 0) return { migratedContracts: 0, migratedVersions: 0, unresolved: [] };
    const artifacts = this.artifacts.listArtifacts();
    if (!artifacts.length) return { migratedContracts: 0, migratedVersions: 0, unresolved: [] };
    const names = new Set<string>();
    const unresolved: string[] = [];
    let migratedContracts = 0;
    let migratedVersions = 0;
    const now = new Date().toISOString();
    for (const artifact of artifacts) {
      const base = artifact.fileName.replace(/\.wasm$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 48) || 'contract';
      let name = `${base} · ${artifact.sha256.slice(0, 6)}`;
      let suffix = 1;
      while (names.has(name.toLowerCase())) name = `${base} · ${artifact.sha256.slice(0, 8)}-${++suffix}`;
      names.add(name.toLowerCase());
      const contractId = randomUUID();
      const versionId = randomUUID();
      const contract: ContractRecord = {
        id: contractId,
        name,
        revision: 1,
        currentVersionId: versionId,
        baselineVersionId: null,
        archived: false,
        createdAt: now,
        updatedAt: now,
      };
      if (!artifact.storedBytesVerified) unresolved.push(artifact.id);
      const version: ContractVersionRecord = {
        id: versionId,
        contractId,
        label: 'v1',
        artifactPin: {
          artifactId: artifact.id,
          sha256: artifact.sha256,
          fileName: artifact.fileName,
          requiredProtocol: artifact.requiredProtocol,
        },
        abiFingerprint: sha256(abiFingerprintShape(abiShapeOf(artifact))),
        provenance: {
          kind: 'legacy-migration',
          source: 'legacy artifact inventory (exact digest, no filename inference)',
          importedAt: now,
        },
        createdAt: now,
      };
      const issues = validateContractVersion(version);
      if (issues.length) {
        unresolved.push(artifact.id);
        continue;
      }
      this.store.saveContract(contract);
      this.store.saveVersion(version);
      migratedContracts++;
      migratedVersions++;
    }
    return { migratedContracts, migratedVersions, unresolved };
  }

  list(): ContractWithVersions[] {
    const usage = this.store.artifactUsageCounts();
    return this.store.listContracts(true).map((contract) => this.decorate(contract, usage));
  }

  private decorate(
    contract: ContractRecord,
    usage = this.store.artifactUsageCounts(),
  ): ContractWithVersions {
    const versions = this.store.listVersions(contract.id).map((version) => {
      const itemUsage = usage.get(version.artifactPin.sha256) ?? { scenarios: 0, runs: 0, suites: 0 };
      const roles: Array<'current' | 'baseline'> = [];
      if (contract.currentVersionId === version.id) roles.push('current');
      if (contract.baselineVersionId === version.id) roles.push('baseline');
      return { ...version, usage: itemUsage, pointerRoles: roles };
    });
    const aggregate = versions.reduce(
      (sum, version) => ({
        scenarios: sum.scenarios + version.usage.scenarios,
        runs: sum.runs + version.usage.runs,
        suites: sum.suites + version.usage.suites,
      }),
      { scenarios: 0, runs: 0, suites: 0 },
    );
    return { ...contract, versions, usage: aggregate };
  }

  get(contractId: string): ContractWithVersions {
    const contract = this.store.getContract(contractId);
    if (!contract) fail('CONTRACT_NOT_FOUND', 'Contract was not found in this project.', 'Refresh the contracts list.');
    return this.decorate(contract);
  }

  create(name: unknown): ContractRecord {
    const clean = contractName(name);
    const existing = this.store
      .listContracts(true)
      .find((item) => item.name.toLowerCase() === clean.toLowerCase());
    if (existing)
      fail('CONTRACT_EXISTS', `A contract named "${existing.name}" already exists in this project.`, 'Open the existing contract or choose a distinct name.');
    const now = new Date().toISOString();
    const record: ContractRecord = {
      id: randomUUID(),
      name: clean,
      revision: 1,
      currentVersionId: null,
      baselineVersionId: null,
      archived: false,
      createdAt: now,
      updatedAt: now,
    };
    this.store.saveContract(record);
    return record;
  }

  registerVersion(input: {
    contractId?: unknown;
    contractName?: unknown;
    label?: unknown;
    artifactId: unknown;
    provenance?: { kind?: unknown; source?: unknown; note?: unknown };
    expectedRevision?: unknown;
  }): {
    created: boolean;
    contract: ContractRecord;
    version: ContractVersionRecord;
    provenanceRecorded: boolean;
  } {
    if (typeof input.artifactId !== 'string' || !/^art_[a-f0-9]{64}$/.test(input.artifactId))
      fail('INVALID_ARTIFACT', 'Choose a verified artifact to pin.', 'Upload or import the WASM first.');
    const artifact = this.artifacts.getArtifact(input.artifactId);
    if (!artifact.storedBytesVerified)
      fail('UNVERIFIED_ARTIFACT', 'Artifact bytes failed verification and cannot be pinned.', 'Re-import the verified WASM bytes.');
    if (artifact.requiredProtocol > artifact.backendCeiling)
      fail('UNSUPPORTED_PROTOCOL', `Artifact requires Protocol ${artifact.requiredProtocol}; this backend supports ${artifact.backendCeiling}.`, 'Rebuild the contract for the supported protocol or select a qualified backend.');
    let contract: ContractRecord | undefined;
    if (input.contractId !== undefined) {
      if (typeof input.contractId !== 'string' || !RESOURCE_ID_PATTERN.test(input.contractId))
        fail('INVALID_CONTRACT', 'Invalid contract identifier.', 'Refresh the contracts list.');
      contract = this.store.getContract(input.contractId);
      if (!contract) fail('CONTRACT_NOT_FOUND', 'Contract was not found in this project.', 'Refresh the contracts list.');
      if (input.expectedRevision !== undefined && input.expectedRevision !== contract.revision)
        fail('CONFLICT', 'Contract changed while you were editing. Refresh before registering a version.', 'Reload the contract and retry.');
      if (contract.archived)
        fail('CONTRACT_ARCHIVED', 'Unarchive this contract before adding a version.', 'Unarchive the contract or create a new one.');
    } else {
      const name = contractName(input.contractName);
      const match = this.store.listContracts(true).find((item) => item.name.toLowerCase() === name.toLowerCase());
      contract = match ?? this.create(name);
    }
    const existing = this.store.findVersionByDigest(contract.id, artifact.sha256);
    const now = new Date().toISOString();
    const kind = PROVENANCE_SOURCES.includes(input.provenance?.kind as ProvenanceSource)
      ? (input.provenance!.kind as ProvenanceSource)
      : 'local-upload';
    const source =
      typeof input.provenance?.source === 'string' && input.provenance.source.trim()
        ? input.provenance.source.trim().slice(0, 500)
        : 'local artifact upload';
    if (existing) {
      // Same bytes for the same logical contract opens the existing version.
      let provenanceRecorded = false;
      const previous = Array.isArray(existing.metadata?.provenanceHistory)
        ? (existing.metadata!.provenanceHistory as unknown[])
        : [];
      const already = previous.some(
        (item) => item && typeof item === 'object' && (item as { source?: string }).source === source,
      );
      if (!already) {
        const metadata: Record<string, unknown> = {
          ...(existing.metadata ?? {}),
          provenanceHistory: [...previous, { kind, source, importedAt: now }].slice(-20),
        };
        void metadata;
        const updated: ContractVersionRecord = { ...existing, metadata };
        this.store.deleteVersion(existing.id);
        this.store.saveVersion(updated);
        provenanceRecorded = true;
        return { created: false, contract: this.store.getContract(contract.id)!, version: updated, provenanceRecorded };
      }
      return { created: false, contract: this.store.getContract(contract.id)!, version: existing, provenanceRecorded };
    }
    const version: ContractVersionRecord = {
      id: randomUUID(),
      contractId: contract.id,
      label:
        typeof input.label === 'string' && input.label.trim()
          ? input.label.trim().slice(0, 120)
          : `v${this.store.listVersions(contract.id).length + 1}`,
      artifactPin: {
        artifactId: artifact.id,
        sha256: artifact.sha256,
        fileName: artifact.fileName,
        requiredProtocol: artifact.requiredProtocol,
      },
      abiFingerprint: sha256(abiFingerprintShape(abiShapeOf(artifact))),
      provenance: {
        kind,
        source,
        importedAt: now,
        ...(typeof input.provenance?.note === 'string' ? { note: input.provenance.note.slice(0, 300) } : {}),
      },
      createdAt: now,
    };
    const issues = validateContractVersion(version);
    if (issues.length) fail('INVALID_VERSION', issues.join(' '), 'Review the artifact metadata.');
    this.store.saveVersion(version);
    const updated: ContractRecord = {
      ...contract,
      revision: contract.revision + 1,
      currentVersionId: contract.currentVersionId ?? version.id,
      updatedAt: now,
    };
    this.store.saveContract(updated);
    return { created: true, contract: updated, version, provenanceRecorded: true };
  }

  setPointer(input: {
    contractId: unknown;
    pointer: unknown;
    versionId: unknown;
    expectedRevision?: unknown;
  }): { contract: ContractRecord } {
    if (typeof input.contractId !== 'string' || !RESOURCE_ID_PATTERN.test(input.contractId))
      fail('INVALID_CONTRACT', 'Invalid contract identifier.', 'Refresh the contracts list.');
    const contract = this.store.getContract(input.contractId);
    if (!contract) fail('CONTRACT_NOT_FOUND', 'Contract was not found in this project.', 'Refresh the contracts list.');
    if (input.expectedRevision !== undefined && input.expectedRevision !== contract.revision)
      fail('CONFLICT', 'Contract changed. Refresh before moving the pointer.', 'Reload the contract and retry.');
    if (input.pointer !== 'current' && input.pointer !== 'baseline')
      fail('INVALID_POINTER', 'Pointer must be current or baseline.', 'Choose current or baseline.');
    let versionId: string | null = null;
    if (input.versionId !== null) {
      if (typeof input.versionId !== 'string' || !RESOURCE_ID_PATTERN.test(input.versionId))
        fail('INVALID_VERSION', 'Invalid version identifier.', 'Choose a pinned version in this contract.');
      const version = this.store.getVersion(input.versionId);
      if (!version || version.contractId !== contract.id)
        fail('VERSION_NOT_IN_CONTRACT', 'That version does not belong to this contract in this project.', 'Choose a version from this contract.');
      versionId = version.id;
    } else if (input.pointer === 'current') {
      fail('CURRENT_REQUIRED', 'A contract needs a current version once versions exist.', 'Choose a version for current.');
    }
    const updated: ContractRecord = {
      ...contract,
      revision: contract.revision + 1,
      ...(input.pointer === 'current' ? { currentVersionId: versionId } : { baselineVersionId: versionId }),
      updatedAt: new Date().toISOString(),
    };
    this.store.saveContract(updated);
    return { contract: updated };
  }

  archive(contractId: unknown, archived: unknown): { contract: ContractRecord } {
    if (typeof contractId !== 'string' || !RESOURCE_ID_PATTERN.test(contractId))
      fail('INVALID_CONTRACT', 'Invalid contract identifier.', 'Refresh the contracts list.');
    const contract = this.store.getContract(contractId);
    if (!contract) fail('CONTRACT_NOT_FOUND', 'Contract was not found in this project.', 'Refresh the contracts list.');
    if (typeof archived !== 'boolean') fail('INVALID_REQUEST', 'Archived must be boolean.', 'Pass archived true or false.');
    const updated = { ...contract, archived, revision: contract.revision + 1, updatedAt: new Date().toISOString() };
    this.store.saveContract(updated);
    return { contract: updated };
  }

  removeVersion(versionId: unknown): { removed: true } {
    if (typeof versionId !== 'string' || !RESOURCE_ID_PATTERN.test(versionId))
      fail('INVALID_VERSION', 'Invalid version identifier.', 'Refresh the contract.');
    const version = this.store.getVersion(versionId);
    if (!version) fail('VERSION_NOT_FOUND', 'Version was not found in this project.', 'Refresh the contract.');
    const contract = this.store.getContract(version.contractId);
    if (!contract) fail('CONTRACT_NOT_FOUND', 'Contract was not found in this project.', 'Refresh the contract.');
    if (contract.currentVersionId === versionId || contract.baselineVersionId === versionId)
      fail('VERSION_REFERENCED', 'A current or baseline pointer references this version. Move the pointer or archive the contract first.', 'Set another version pointer before deleting.');
    if (this.store.versionReferenced(versionId, version.artifactPin.sha256))
      fail('VERSION_REFERENCED', 'Saved scenarios, suites or runs reference this version digest. Archiving keeps the evidence intact.', 'Keep the version or archive the contract.');
    this.store.deleteVersion(versionId);
    this.store.saveContract({ ...contract, revision: contract.revision + 1, updatedAt: new Date().toISOString() });
    return { removed: true };
  }

  compare(input: {
    versionA: unknown;
    versionB: unknown;
    scenarioId?: unknown;
  }) {
    if (typeof input.versionA !== 'string' || typeof input.versionB !== 'string')
      fail('INVALID_VERSION', 'Choose two pinned versions.', 'Select version A and version B.');
    const a = this.store.getVersion(input.versionA);
    const b = this.store.getVersion(input.versionB);
    if (!a || !b) fail('VERSION_NOT_FOUND', 'Choose versions from this project.', 'Refresh the contracts list.');
    if (a.contractId !== b.contractId)
      fail('CONTRACT_MISMATCH', 'Compare versions of the same logical contract.', 'Select two versions of one contract.');
    const artifactA = this.artifacts.getArtifact(a.artifactPin.artifactId);
    const artifactB = this.artifacts.getArtifact(b.artifactPin.artifactId);
    let scenario: Scenario | undefined;
    if (typeof input.scenarioId === 'string') {
      const saved = this.store.config<Scenario>('scenario', input.scenarioId);
      if (!saved) fail('SCENARIO_NOT_FOUND', 'Scenario was not found in this project.', 'Choose a saved scenario.');
      scenario = saved;
    }
    const diff = compareAbi(abiShapeOf(artifactA), abiShapeOf(artifactB), scenario);
    return {
      contractId: a.contractId,
      versionA: { id: a.id, label: a.label, sha256: a.artifactPin.sha256, protocol: a.artifactPin.requiredProtocol, abiFingerprint: a.abiFingerprint },
      versionB: { id: b.id, label: b.label, sha256: b.artifactPin.sha256, protocol: b.artifactPin.requiredProtocol, abiFingerprint: b.abiFingerprint },
      ...diff,
    };
  }
}

export type { FixtureRecordSummary };
