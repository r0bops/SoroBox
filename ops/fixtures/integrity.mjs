import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';

export function verifyFile(root, item) {
  const base = resolve(root, 'artifacts');
  const file = realpathSync(resolve(root, item.path));
  if (!file.startsWith(base + sep)) throw new Error('Fixture path escapes the artifact directory');
  const stat = statSync(file);
  if (!stat.isFile() || !stat.size || stat.size > 1048576)
    throw new Error('Expected a regular WASM file up to 1 MiB');
  const bytes = readFileSync(file);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== item.sha256) throw new Error(`SHA-256 mismatch for ${item.id}, observed ${digest}`);
  return bytes;
}

export function prerequisites(id, spec) {
  const ids = new Set([id, ...(spec.dependencies ?? [])]);
  function collect(node) {
    if (!node || typeof node !== 'object') return;
    if (typeof node.fixture === 'string') ids.add(node.fixture);
    Object.values(node).forEach(collect);
  }
  collect(spec.sessions);
  return [...ids];
}

export function matchesInterface(current, expected) {
  const same = (a, b) =>
    Array.isArray(a) && Array.isArray(b) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  return (
    expected?.accepted &&
    current.accepted &&
    current.sha256 === expected.sha256 &&
    current.requiredProtocol === expected.requiredProtocol &&
    current.deploymentEligible &&
    current.constructor.supported &&
    current.constructor.signature === expected.constructor.signature &&
    current.functions === expected.callableNames.length &&
    current.callable === current.functions &&
    same(current.signatures, expected.signatures) &&
    same(current.callableNames, expected.callableNames) &&
    same(current.hostCallbacks, expected.hostCallbacks)
  );
}

export function missingPrerequisites(ids, verified, fixtures) {
  return ids.filter(
    (id) => !verified.has(id) || fixtures.find((f) => f.id === id)?.checks.some((c) => c.status === 'FAIL'),
  );
}
