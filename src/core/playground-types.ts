export const PLAYGROUND_BACKEND_PROTOCOL = 30;
export const PLAYGROUND_MAX_BYTES = 1024 * 1024;
export const PLAYGROUND_MAX_SPEC_ENTRIES = 200;
export const PLAYGROUND_MAX_FUNCTIONS = 100;
export const PLAYGROUND_MAX_TYPES = 100;
export const PLAYGROUND_MAX_INPUTS = 32;
export const PLAYGROUND_MAX_MEMBERS = 64;
export const PLAYGROUND_MAX_TYPE_DEPTH = 8;
export const PLAYGROUND_MAX_TYPE_NODES = 2000;

export const PLAYGROUND_SUPPORTED_TYPES = new Set([
  'bool',
  'address',
  'muxed_address',
  'symbol',
  'string',
  'u32',
  'i32',
  'u64',
  'i64',
  'u128',
  'i128',
  'u256',
  'i256',
  'bytes',
  'val',
  'error',
  'timepoint',
  'duration',
]);

export type PrimitiveTypeName =
  | 'bool'
  | 'address'
  | 'symbol'
  | 'string'
  | 'u32'
  | 'i32'
  | 'u64'
  | 'i64'
  | 'u128'
  | 'i128'
  | 'u256'
  | 'i256'
  | 'bytes'
  | 'val'
  | 'error'
  | 'timepoint'
  | 'duration'
  | 'muxed_address';

export type TypeNode =
  | { kind: 'primitive'; name: PrimitiveTypeName }
  | { kind: 'void' }
  | { kind: 'bytes_n'; n: number }
  | { kind: 'vec'; element: TypeNode }
  | { kind: 'map'; key: TypeNode; value: TypeNode }
  | { kind: 'option'; value: TypeNode }
  | { kind: 'result'; ok: TypeNode; error: TypeNode }
  | { kind: 'tuple'; items: TypeNode[] }
  | { kind: 'udt'; name: string }
  | { kind: 'builtin'; name: 'Context' };

export type PlaygroundArtifactStatus =
  | 'ready'
  | 'unsupported_protocol'
  | 'invalid_artifact'
  | 'unsupported_signature'
  | 'inspection_only';

export type PlaygroundCompatibility = 'compatible' | 'unsupported_protocol' | 'inspection_only';

export interface PlaygroundTypeInfo {
  display: string;
  kind: 'primitive' | 'void' | 'udt' | 'complex' | 'builtin';
  supported: boolean;
  reason?: string;
  node?: TypeNode;
}

export interface PlaygroundInput {
  name: string;
  doc: string;
  type: PlaygroundTypeInfo;
}

export interface PlaygroundOutput {
  type: PlaygroundTypeInfo;
}

export interface PlaygroundFunction {
  name: string;
  doc: string;
  inputs: PlaygroundInput[];
  outputs: PlaygroundOutput[];
  signature: string;
  callable: boolean;
  unsupportedReason?: string;
}

export interface PlaygroundConstructor {
  present: boolean;
  doc: string;
  inputs: PlaygroundInput[];
  signature: string;
  supported: boolean;
  reason?: string;
}

export interface PlaygroundField {
  name: string;
  doc: string;
  type: string;
  typeNode?: TypeNode;
}

export interface PlaygroundCase {
  name: string;
  doc: string;
  value?: number;
}

export interface PlaygroundTypeDefinition {
  kind: 'struct' | 'enum' | 'union' | 'error_enum';
  name: string;
  doc: string;
  signature: string;
  fields: PlaygroundField[];
  cases: PlaygroundCase[];
}

export interface PlaygroundDeployment {
  ready: boolean;
  reason?: string;
}

export interface PlaygroundArtifact {
  id: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  requiredProtocol: number;
  preRelease: number;
  backendCeiling: number;
  compatibility: PlaygroundCompatibility;
  status: PlaygroundArtifactStatus;
  statusLabel: string;
  deployment: PlaygroundDeployment;
  functions: PlaygroundFunction[];
  constructor: PlaygroundConstructor;
  types: PlaygroundTypeDefinition[];
  signatures: string[];
  createdAt: string;
  updatedAt: string;
  storedBytesVerified: boolean;
  inspectionOnly?: boolean;
  hostCallbacks?: string[];
}

export interface PlaygroundListResponse {
  enabled: boolean;
  backendCeiling: number;
  maxBytes: number;
  artifacts: PlaygroundArtifact[];
}

export interface PlaygroundDetailResponse {
  artifact: PlaygroundArtifact;
}

export interface PlaygroundUploadResponse {
  created: boolean;
  artifact: PlaygroundArtifact;
}

export interface PlaygroundApiError {
  error: {
    code: string;
    message: string;
    recovery: string;
    details?: Record<string, unknown>;
  };
}

export function playgroundStatusLabel(status: PlaygroundArtifactStatus): string {
  switch (status) {
    case 'ready':
      return 'Ready for deployment';
    case 'unsupported_protocol':
      return 'Unsupported protocol';
    case 'invalid_artifact':
      return 'Invalid artifact';
    case 'unsupported_signature':
      return 'Unsupported signature';
    case 'inspection_only':
      return 'Inspection only · runtime unavailable';
  }
}
