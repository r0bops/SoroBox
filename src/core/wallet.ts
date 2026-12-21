import type { PlaygroundFunction } from './playground-types.js';

export const WALLET_PUBLIC_KEY_BYTES = 65;

/** Inspect a 65-byte wallet public key without assuming a universal scheme. */
export function inspectWalletPublicKey(raw: Buffer | Uint8Array | string) {
  const bytes =
    typeof raw === 'string'
      ? /^[0-9a-fA-F]*$/.test(raw) && raw.length % 2 === 0
        ? Buffer.from(raw, 'hex')
        : Buffer.alloc(0)
      : Buffer.from(raw);
  const errors: string[] = [];
  if (bytes.length !== WALLET_PUBLIC_KEY_BYTES)
    errors.push(`Expected exactly ${WALLET_PUBLIC_KEY_BYTES} bytes, observed ${bytes.length}.`);
  const allZero = bytes.length > 0 && bytes.every((byte) => byte === 0);
  if (errors.length === 0 && allZero)
    errors.push('The 65-byte key is all zeroes and cannot identify a wallet signer.');
  const prefix = bytes.length === WALLET_PUBLIC_KEY_BYTES ? bytes[0] : undefined;
  return {
    valid: errors.length === 0,
    length: bytes.length,
    schemeHint:
      prefix === 0x04 ? 'uncompressed-secp256k1-prefix' : prefix === 0x02 || prefix === 0x03 ? 'compressed-prefix' : 'custom-or-ed25519-extended',
    allZero,
    errors,
    note: 'Credential validation is structural. Host-driven wallet authorization must still be exercised through a protected operation.',
  };
}

/** Reserved host callback, never offered as an ordinary selectable ABI method. */
export function isReservedAuthCallback(name: string): boolean {
  return name === '__check_auth' || name === 'check_auth';
}

export function splitWalletInterface(functions: PlaygroundFunction[]) {
  const ordinary = functions.filter((fn) => !isReservedAuthCallback(fn.name));
  const callbacks = functions.filter((fn) => isReservedAuthCallback(fn.name));
  return {
    ordinary,
    callbacks,
    selectableCount: ordinary.filter((fn) => fn.callable).length,
    callbackCount: callbacks.length,
    note: 'Host callback __check_auth is invoked by the host through a protected operation and is not an ordinary ABI count.',
  };
}

export interface WalletAuthPlan {
  kind: 'smart-wallet' | 'demo-wallet';
  callback: '__check_auth';
  credentialScheme: string;
  hostContext: string;
  structuralChecks: string[];
  hostEnforced: boolean;
  blocker?: { code: string; reason: string; next: string };
}

/** Credential support depends on the active worker handshake and signer profile. */
export function planWalletAuthorization(input: {
  kind: 'smart-wallet' | 'demo-wallet';
  credentialLength?: number;
  capability?: {
    customWalletCredentials?: boolean;
    addresses?: boolean;
  };
}): WalletAuthPlan {
  const checks = [
    'Validate the credential encoding and declared signer/policy structures before deployment.',
    'Use a real protected operation (for example token transfer) rather than calling __check_auth directly.',
    'Compare successful authorization with insufficient, altered or expired credentials from equivalent starting state.',
  ];
  if (input.credentialLength !== undefined && input.credentialLength !== 65)
    checks.push(`Reject credential length ${input.credentialLength}; exactly 65 bytes are required.`);
  const supported = input.capability?.customWalletCredentials === true;
  return {
    kind: input.kind,
    callback: '__check_auth',
    credentialScheme:
      input.kind === 'demo-wallet'
        ? '65-byte wallet public key plus host Context::__check_auth'
        : 'delegated signer credentials and policy rules (OpenZeppelin smart account)',
    hostContext: 'Soroban host invokes __check_auth with auth::Context and the authorization signature payload',
    structuralChecks: checks,
    hostEnforced: supported,
    ...(supported
      ? {}
      : {
          blocker: {
            code: 'WALLET_CREDENTIAL_BACKEND_REQUIRED',
            reason:
              'The selected profile has not advertised custom wallet credentials.',
            next:
              'Rebuild the worker and open the signed wallet drafts in the OpenZeppelin integration.',
          },
        }),
  };
}
