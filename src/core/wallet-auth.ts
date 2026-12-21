import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { Address, authorizeEntry, authorizeInvocation, Keypair, xdr } from '@stellar/stellar-sdk';
import { DIGEST } from './example-catalog.js';
import type { Deployment } from './lab-types.js';

const bytes = xdr.ScVal.scvBytes;
const sym = xdr.ScVal.scvSymbol;
function struct(fields: Record<string, xdr.ScVal>) {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: sym(k), val: fields[k]! })),
  );
}
function sha256(data: string | Uint8Array) {
  return createHash('sha256').update(data).digest();
}

// Test authenticator for the pinned demo wallet. No browser passkey, device
// attestation or user key. Only the public key goes into the worker ledger.
export function createAuthenticator() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-65),
    authorize(payload: Uint8Array) {
      const client = Buffer.from(
        JSON.stringify({
          type: 'webauthn.get',
          challenge: Buffer.from(payload).toString('base64url'),
          origin: 'https://localhost',
          crossOrigin: false,
        }),
      );
      const auth = Buffer.concat([sha256('localhost'), Buffer.from([5, 0, 0, 0, 1])]);
      // The host only accepts canonical low-S signatures.
      for (let i = 0; i < 64; i++) {
        const signature = sign('sha256', Buffer.concat([auth, sha256(client)]), {
          key: privateKey,
          dsaEncoding: 'ieee-p1363',
        });
        if (signature[32]! < 127)
          return struct({
            authenticator_data: bytes(auth),
            client_data_json: bytes(client),
            credential_id: bytes(Buffer.from([1, 2])),
            signature: bytes(signature),
          });
      }
      throw Error('Unable to create a canonical test authenticator signature.');
    },
  };
}

// The wallet's __check_auth is invoked by Soroban, never directly as a call.
// The OZ Delegated entries authorize the account-specific digest preimage.
export function walletCredentials(
  target: Deployment,
  delegates: Keypair[],
  authenticator?: ReturnType<typeof createAuthenticator>,
  wrongChallenge = false,
) {
  const address = target.contract;
  const digest = target.verifiedCodeSha256;
  if (digest !== DIGEST.wallet07d && digest !== DIGEST.wallet07e)
    throw Error('Wallet code is not qualified.');
  return {
    address,
    async entries(entry: xdr.SorobanAuthorizationEntry, expires: number, network: string) {
      const extra: xdr.SorobanAuthorizationEntry[] = [];
      const wallet = await authorizeEntry(
        entry,
        async (_pre, payload) => {
          if (digest === DIGEST.wallet07e) {
            if (!authenticator)
              throw Error('Start a fresh wallet scenario to generate the private test authenticator.');
            return { signatureScVal: authenticator.authorize(wrongChallenge ? Buffer.alloc(32) : payload) };
          }
          const ids = xdr.ScVal.scvVec([xdr.ScVal.scvU32(0)]);
          const account = new Address(address);
          const signers: xdr.ScMapEntry[] = [];
          for (const signer of delegates.sort((a, b) => Buffer.compare(a.rawPublicKey(), b.rawPublicKey()))) {
            signers.push(
              new xdr.ScMapEntry({
                key: xdr.ScVal.scvVec([sym('Delegated'), new Address(signer.publicKey()).toScVal()]),
                val: bytes(Buffer.alloc(0)),
              }),
            );
            const invocation = new xdr.SorobanAuthorizedInvocation({
              function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
                new xdr.InvokeContractArgs({
                  contractAddress: account.toScAddress(),
                  functionName: '__check_auth',
                  args: [
                    struct({
                      account: account.toScVal(),
                      context_rule_ids: ids,
                      signature_payload: bytes(payload),
                    }),
                  ],
                }),
              ),
              subInvocations: [],
            });
            extra.push(
              await authorizeInvocation({
                signer,
                invocation,
                validUntilLedgerSeq: expires,
                networkPassphrase: network,
                authV2: false,
              }),
            );
          }
          return { signatureScVal: struct({ context_rule_ids: ids, signers: xdr.ScVal.scvMap(signers) }) };
        },
        expires,
        network,
      );
      return [wallet, ...extra];
    },
  };
}
