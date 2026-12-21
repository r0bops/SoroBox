// Layered authorization/admission model. Distinguishes envelope validity,
// account admission, Soroban credentials and contract business logic, and
// records exactly which layer rejected first and what state was consumed.

export type AdmissionLayer =
  | 'none'
  | 'envelope'
  | 'account-admission'
  | 'soroban-credentials'
  | 'contract-logic';

export type CredentialKind =
  | 'source-signature'
  | 'address-credentials'
  | 'wallet-custom-auth';

export interface EnvelopeModel {
  networkPassphrase: string;
  sourceAccount: string;
  sequence: string;
  fee: string;
  maxFee?: string;
  timeBounds?: { minTime?: string; maxTime?: string };
  currentTime?: string;
  operationCount: number;
  allowedOperations?: string[];
  operationTypes: string[];
  operationSourceOverrides?: number[];
  signatures: Array<{ role: string; address: string; weight: number; valid: boolean }>;
  thresholds?: { low: number; med: number; high: number; level?: 'low' | 'med' | 'high' };
  requiredWeight?: number;
}

export interface CredentialModel {
  kind: CredentialKind;
  address?: string;
  nonce?: string;
  consumedNonces?: string[];
  expiresAt?: string;
  issuedAt?: string;
  invocationScope?: string;
  expectedInvocationScope?: string;
  invocationChanged?: boolean;
  expired?: boolean;
  signatureValid?: boolean;
  weight?: number;
  threshold?: number;
  signerRole?: string;
  requiredRole?: string;
  missingSigner?: boolean;
  insufficientWeight?: boolean;
}

export interface ContractOutcome {
  status: 'success' | 'rejected';
  errorDomain?: 'contract' | 'host' | 'authorization' | 'any';
  code?: number;
  name?: string;
  failureLayer?: AdmissionLayer;
  application?: 'not_applied' | 'unknown';
}

export interface AdmissionProfile {
  id: string;
  label: string;
  enforced: string[];
  unsupported: string[];
  sourceOnly: boolean;
}

export function authorizationMode(environment: { signed?: boolean; cosigned?: boolean; signerPolicy?: object }) {
  if (environment.signerPolicy) return 'weighted-signatures';
  return environment.cosigned ? 'two-of-two' : environment.signed ? 'verified-signatures' : 'trusted-local';
}

export const ADMISSION_PROFILES: readonly AdmissionProfile[] = [
  {
    id: 'trusted-local',
    label: 'Trusted local private execution',
    enforced: ['Local loopback isolation', 'Explicit typed scenario validation', 'Contract business rules'],
    unsupported: ['Envelope signatures', 'Weighted account thresholds', 'Soroban address credentials', 'Wallet __check_auth'],
    sourceOnly: false,
  },
  {
    id: 'private-source-signature-v1',
    label: 'Private source-signature profile',
    enforced: ['Envelope network/source/sequence/fee checks', 'Single source Ed25519 signature', 'Operation source constraints', 'Explicit address credentials', 'Pinned delegated and test authenticator wallets'],
    unsupported: ['Weighted multi-signer thresholds', 'Unlisted wallet protocols'],
    sourceOnly: true,
  },
  {
    id: 'private-weighted-v1',
    label: 'Private weighted signature profile',
    enforced: ['Required source signature', 'Distinct selected cosigners', 'Minimum combined signer weight'],
    unsupported: ['Classic account authorization', 'Soroban address credentials', 'Wallet __check_auth'],
    sourceOnly: false,
  },
  {
    id: 'private-two-of-two-v1',
    label: 'Private two-of-two profile',
    enforced: ['Source signature', 'Independent worker cosignature', 'Fixed signer order'],
    unsupported: ['Weighted account thresholds', 'Soroban address credentials', 'Wallet __check_auth'],
    sourceOnly: false,
  },
];

export interface AdmissionResult {
  admitted: boolean;
  firstRejectingLayer: AdmissionLayer;
  code: string;
  message: string;
  next: string;
  layers: Array<{
    layer: Exclude<AdmissionLayer, 'none'>;
    passed: boolean;
    checked: boolean;
    details: string[];
  }>;
  consumed: {
    accountSequence: 'incremented' | 'unchanged' | 'unknown';
    feeCharged: 'yes' | 'no' | 'unknown';
    nonceConsumed: boolean;
    contractStateWritten: boolean;
  };
  backendQualification: {
    profile: string;
    supportsWeightedThresholds: boolean;
    supportsCustomWalletAuth: boolean;
    supportsAddressCredentials: boolean;
  };
}

function layerRecord(
  layer: Exclude<AdmissionLayer, 'none'>,
  checked: boolean,
  passed: boolean,
  details: string[],
) {
  return { layer, checked, passed, details };
}

/** Evaluate admission in strict layer order and expose the first rejection. */
export function evaluateAdmission(input: {
  envelope?: EnvelopeModel;
  credential?: CredentialModel;
  contract?: ContractOutcome;
  profile?: Pick<AdmissionProfile, 'id'> & {
    expectedCosigner?: string;
    supportsWeightedThresholds?: boolean;
    supportsCustomWalletAuth?: boolean;
    supportsAddressCredentials?: boolean;
  };
}): AdmissionResult {
  const profileId = input.profile?.id ?? 'private-source-signature-v1';
  const supportsWeightedThresholds = input.profile?.supportsWeightedThresholds === true;
  const supportsCustomWalletAuth = input.profile?.supportsCustomWalletAuth === true;
  const supportsAddressCredentials = input.profile?.supportsAddressCredentials === true;
  const qualification = {
    profile: profileId,
    supportsWeightedThresholds,
    supportsCustomWalletAuth,
    supportsAddressCredentials,
  };
  const envelopeDetails: string[] = [];
  let envelopePassed = true;
  let envelopeCode = 'ENVELOPE_REJECTED';
  let envelopeMessage = '';
  let envelopeNext = 'Review the transaction envelope fields before retrying.';
  const env = input.envelope;
  if (env) {
    if (!env.networkPassphrase) {
      envelopePassed = false;
      envelopeCode = 'NETWORK_MISSING';
      envelopeMessage = 'Envelope has no network passphrase.';
    } else if (env.operationCount < 0 || env.operationTypes.length !== env.operationCount) {
      envelopePassed = false;
      envelopeCode = 'INVALID_OPERATIONS';
      envelopeMessage = 'Operation count does not match the envelope operations.';
    } else if (env.allowedOperations && env.operationTypes.some((type) => !env.allowedOperations!.includes(type))) {
      envelopePassed = false;
      envelopeCode = 'OPERATION_NOT_ALLOWED';
      envelopeMessage = 'Envelope contains an operation type not allowed by the scenario profile.';
    } else if ((env.operationSourceOverrides ?? []).length > 0) {
      envelopePassed = false;
      envelopeCode = 'OPERATION_SOURCE_OVERRIDE';
      envelopeMessage = 'Operation-level source overrides are not permitted on this profile.';
    } else if (env.maxFee !== undefined && BigInt(env.fee || '0') > BigInt(env.maxFee)) {
      envelopePassed = false;
      envelopeCode = 'FEE_EXCEEDS_CAP';
      envelopeMessage = `Envelope fee ${env.fee} exceeds the configured cap ${env.maxFee}.`;
    } else if (env.timeBounds) {
      const now = env.currentTime ? BigInt(env.currentTime) : undefined;
      if (now !== undefined) {
        if (env.timeBounds.minTime !== undefined && now < BigInt(env.timeBounds.minTime)) {
          envelopePassed = false;
          envelopeCode = 'TIME_BOUNDS_NOT_YET_VALID';
          envelopeMessage = 'Current ledger time is before the envelope time bounds.';
        } else if (env.timeBounds.maxTime !== undefined && now > BigInt(env.timeBounds.maxTime)) {
          envelopePassed = false;
          envelopeCode = 'TIME_BOUNDS_EXPIRED';
          envelopeMessage = 'Envelope time bounds have expired.';
        }
      }
    }
    if (envelopePassed && env.signatures.length === 0) {
      envelopePassed = false;
      envelopeCode = 'MISSING_SIGNATURE';
      envelopeMessage = 'Envelope has no signatures.';
    }
    if (envelopePassed && profileId === 'private-two-of-two-v1') {
      const [source, second] = env.signatures;
      const expected = input.profile?.expectedCosigner;
      if (env.signatures.length !== 2 || !expected || expected === env.sourceAccount ||
          !source?.valid || source.address !== env.sourceAccount || !second?.valid || second.address !== expected) {
        envelopePassed = false;
        envelopeCode = 'INVALID_SIGNER_PAIR';
        envelopeMessage = 'The source and the configured worker cosigner must both sign, in that order.';
      } else if (env.thresholds) {
        envelopePassed = false;
        envelopeCode = 'MULTI_SIGNER_UNSUPPORTED';
        envelopeMessage = 'The fixed two-signature profile does not enforce account weights.';
      } else envelopeDetails.push('Both required signer identities match.');
    } else if (envelopePassed) {
      if (env.thresholds) {
        const level = env.thresholds.level ?? 'med';
        const required = env.requiredWeight ?? env.thresholds[level];
        const validWeight = env.signatures
          .filter((sig) => sig.valid)
          .reduce((sum, sig) => sum + sig.weight, 0);
        if (env.signatures.length > 1 && !supportsWeightedThresholds) {
          envelopePassed = false;
          envelopeCode = 'MULTI_SIGNER_UNSUPPORTED';
          envelopeMessage = 'Selected profile verifies a single source signature and cannot enforce weighted thresholds.';
          envelopeNext = 'Use a qualified backend profile that enforces account thresholds.';
        } else if (validWeight < required) {
          envelopePassed = false;
          envelopeCode = 'INSUFFICIENT_WEIGHT';
          envelopeMessage = `Valid signer weight ${validWeight} is below the required ${required}.`;
        } else envelopeDetails.push(`Valid signer weight ${validWeight} meets threshold ${required}.`);
      } else {
        const sourceSigs = env.signatures.filter((sig) => sig.address === env.sourceAccount);
        if (sourceSigs.length === 0) {
          envelopePassed = false;
          envelopeCode = 'MISSING_SOURCE_SIGNATURE';
          envelopeMessage = 'Envelope is missing a signature from its source account.';
        } else if (sourceSigs.some((sig) => !sig.valid)) {
          envelopePassed = false;
          envelopeCode = 'INVALID_SIGNATURE';
          envelopeMessage = 'A supplied source signature did not verify.';
        }
      }
      envelopeDetails.push('Network, source, sequence, operation and fee fields are structurally present.');
    }
  }
  const envelopeLayer = layerRecord('envelope', !!env, envelopePassed, envelopeDetails);

  // Account admission (sequence, fee debit/consumption).
  const accountDetails: string[] = [];
  let accountChecked = false;
  let accountPassed = true;
  let accountCode = '';
  let accountMessage = '';
  if (env) {
    accountChecked = true;
    if (!/^\d+$/.test(env.sequence || '')) {
      accountPassed = false;
      accountCode = 'INVALID_SEQUENCE';
      accountMessage = 'Source account sequence is not a canonical integer.';
    } else accountDetails.push(`Source account ${env.sourceAccount} sequence ${env.sequence} admitted.`);
  }
  const accountLayer = layerRecord('account-admission', accountChecked, accountPassed, accountDetails);

  const credentialDetails: string[] = [];
  let credentialChecked = Boolean(input.credential);
  let credentialPassed = true;
  let credentialCode = '';
  let credentialMessage = '';
  const cred = input.credential;
  if (cred) {
    credentialDetails.push(`Credential kind ${cred.kind}.`);
    if (cred.kind === 'wallet-custom-auth' && !supportsCustomWalletAuth) {
      credentialPassed = false;
      credentialCode = 'WALLET_CREDENTIAL_UNSUPPORTED';
      credentialMessage = 'Selected backend cannot invoke custom wallet __check_auth credentials.';
    } else if (cred.kind === 'address-credentials' && !supportsAddressCredentials) {
      credentialPassed = false;
      credentialCode = 'ADDRESS_CREDENTIALS_UNSUPPORTED';
      credentialMessage = 'Selected backend does not enforce Soroban address credentials.';
    } else if (cred.missingSigner) {
      credentialPassed = false;
      credentialCode = 'MISSING_SIGNER';
      credentialMessage = 'A required signer is missing from the credential evidence.';
    } else if (cred.requiredRole && cred.signerRole !== cred.requiredRole) {
      credentialPassed = false;
      credentialCode = 'WRONG_ROLE';
      credentialMessage = `Signer role ${cred.signerRole ?? 'unknown'} does not satisfy required role ${cred.requiredRole}.`;
    } else if (cred.expired || cred.expiresAt && Date.parse(cred.expiresAt) < Date.now()) {
      credentialPassed = false;
      credentialCode = 'CREDENTIAL_EXPIRED';
      credentialMessage = 'Soroban authorization credential has expired.';
    } else if (cred.nonce && cred.consumedNonces?.includes(cred.nonce)) {
      credentialPassed = false;
      credentialCode = 'NONCE_REPLAYED';
      credentialMessage = 'Authorization nonce was already consumed.';
    } else if (cred.invocationChanged || (cred.invocationScope && cred.expectedInvocationScope && cred.invocationScope !== cred.expectedInvocationScope)) {
      credentialPassed = false;
      credentialCode = 'INVOCATION_SCOPE_CHANGED';
      credentialMessage = 'Authorization was signed for a different invocation scope.';
    } else if (cred.signatureValid === false) {
      credentialPassed = false;
      credentialCode = 'INVALID_CREDENTIAL_SIGNATURE';
      credentialMessage = 'Authorization credential signature did not verify.';
    } else if (cred.insufficientWeight || (cred.weight !== undefined && cred.threshold !== undefined && cred.weight < cred.threshold)) {
      credentialPassed = false;
      credentialCode = 'INSUFFICIENT_WEIGHT';
      credentialMessage = 'Credential weight is below the required authorization threshold.';
    } else credentialDetails.push('Credential scope, nonce, expiry, role and weight checks passed.');
  }
  const credentialLayer = layerRecord('soroban-credentials', credentialChecked, credentialPassed, credentialDetails);

  const contractDetails: string[] = [];
  let contractChecked = Boolean(input.contract);
  let contractPassed = true;
  let contractCode = '';
  let contractMessage = '';
  if (input.contract) {
    if (input.contract.status === 'success') {
      contractDetails.push('Contract execution completed.');
    } else if (
      input.contract.failureLayer === 'contract-logic' ||
      input.contract.errorDomain === 'contract'
    ) {
      contractPassed = false;
      contractCode = input.contract.name ?? `CONTRACT_ERROR_${input.contract.code ?? 'UNKNOWN'}`;
      contractMessage = `Contract rejected the invocation${input.contract.code !== undefined ? ` with code ${input.contract.code}` : ''}.`;
      contractDetails.push('Contract business-rule rejection after admission layers passed.');
    } else {
      contractPassed = false;
      contractCode = 'NON_CONTRACT_FAILURE';
      contractMessage = 'Execution failed outside contract business logic; this does not prove contract rejection.';
    }
  }
  const contractLayer = layerRecord('contract-logic', contractChecked, contractPassed, contractDetails);

  let firstRejectingLayer: AdmissionLayer = 'none';
  let code = 'ADMITTED';
  let message = 'Invocation passed all modeled admission layers.';
  let next = 'Inspect contract output and state evidence.';
  if (!envelopePassed) {
    firstRejectingLayer = 'envelope';
    code = envelopeCode;
    message = envelopeMessage;
    next = envelopeNext;
  } else if (!accountPassed) {
    firstRejectingLayer = 'account-admission';
    code = accountCode;
    message = accountMessage;
    next = 'Refresh the source account sequence before retrying.';
  } else if (!credentialPassed) {
    firstRejectingLayer = 'soroban-credentials';
    code = credentialCode;
    message = credentialMessage;
    next =
      credentialCode === 'WALLET_CREDENTIAL_UNSUPPORTED' || credentialCode === 'ADDRESS_CREDENTIALS_UNSUPPORTED'
        ? 'Use a qualified private backend profile with verified credential enforcement.'
        : 'Correct the credential scope/signer/nonce/expiry before retrying.';
  } else if (!contractPassed) {
    firstRejectingLayer = 'contract-logic';
    code = contractCode;
    message = contractMessage;
    next = 'Review the contract precondition or update the expected rejection code.';
  }
  const admitted = firstRejectingLayer === 'none';
  const rejectedAtEnvelope = firstRejectingLayer === 'envelope' || firstRejectingLayer === 'account-admission';
  const rejectedAtCredentials = firstRejectingLayer === 'soroban-credentials';
  const contractRejected = firstRejectingLayer === 'contract-logic';
  return {
    admitted,
    firstRejectingLayer,
    code,
    message,
    next,
    layers: [envelopeLayer, accountLayer, credentialLayer, contractLayer],
    consumed: {
      accountSequence: rejectedAtEnvelope ? 'unchanged' : admitted ? 'incremented' : 'unknown',
      feeCharged: rejectedAtEnvelope ? 'no' : admitted ? 'yes' : 'unknown',
      nonceConsumed: Boolean(cred?.nonce && credentialPassed && !rejectedAtEnvelope),
      contractStateWritten: contractRejected ? false : admitted ? true : false,
    },
    backendQualification: qualification,
  };
}

export function admissionProfile(id: string): AdmissionProfile | undefined {
  return ADMISSION_PROFILES.find((profile) => profile.id === id);
}
