import { createHash } from 'node:crypto';
import { Address, StrKey, xdr } from '@stellar/stellar-sdk';
import type { FixtureManifestV1, OfflineIndex } from './fixture.js';

const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest();

function deployedAddress(deployer: string, salt: string, passphrase: string) {
  const fromAddress = new xdr.ContractIdPreimageFromAddress({
    address: new Address(deployer).toScAddress(),
    salt: Buffer.from(salt, 'hex'),
  });
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: digest(passphrase),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(fromAddress),
  }));
  return StrKey.encodeContract(digest(preimage.toXdr()));
}

// Only clone authoritative absences for the temporary actor and contracts it
// deploys. Never give a new account somebody else's balance, code or permissions.
// The immutable fixture and its original observation provenance stay unchanged.
export function rebindFixtureActor(
  fixture: FixtureManifestV1, index: OfflineIndex, name: string, fresh: string,
) {
  const actor = fixture.actors.find((a) => a.name === name);
  if (!actor?.address || actor.kind !== 'synthetic') throw Error('Cannot rebind an external identity.');
  const addresses = new Map([[actor.address, fresh]]);
  for (const dep of fixture.contracts) {
    if (dep.deployer !== name || !dep.salt || !dep.contract || dep.testnet) continue;
    if (deployedAddress(actor.address, dep.salt, fixture.network.passphrase) !== dep.contract)
      throw Error('Captured deployment address does not match its actor and salt.');
    addresses.set(dep.contract, deployedAddress(fresh, dep.salt, fixture.network.passphrase));
  }

  for (const [key, captured] of [...index.entries]) {
    if (captured.conflict || captured.value !== null) continue;
    const parsed = xdr.LedgerKey.fromXdr(key, 'base64');
    if (parsed.type !== 'account' && parsed.type !== 'contractData' && parsed.type !== 'trustline') continue;
    const wire = parsed.toXdrObject();
    // Address fields can also occur inside a token's nested balance key.
    const visit = (item: unknown) => {
      if (!item || typeof item !== 'object' || item instanceof Uint8Array) return;
      for (const [field, value] of Object.entries(item)) {
        if ((field === 'ed25519' || field === 'contractId') && value instanceof Uint8Array) {
          const contract = field === 'contractId';
          const target = addresses.get(contract ? StrKey.encodeContract(value) : StrKey.encodeEd25519PublicKey(value));
          if (target) value.set(contract ? StrKey.decodeContract(target) : StrKey.decodeEd25519PublicKey(target));
        } else visit(value);
      }
    };
    visit(wire);
    const mapped = xdr.LedgerKey.fromXdrObject(wire).toXdr('base64');
    if (mapped !== key && !index.entries.has(mapped)) index.entries.set(mapped, captured);
  }
  return addresses;
}
