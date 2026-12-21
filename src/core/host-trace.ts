import { StrKey, xdr } from '@stellar/stellar-sdk';

import type { HostFrame } from './lab-types.js';

// Use only balanced host-generated diagnostic pairs. Contracts can publish
// events with the same symbols, so neither contract events nor auth subtrees
// are valid evidence of an actual call.
export function hostTrace(events: string[] | undefined, prefix: string): HostFrame[] {
  if (!events || events.length > 1024) return [];
  const frames: HostFrame[] = [];
  const stack: { id: string; contract: string; fn: string }[] = [];
  try {
    for (const raw of events) {
      const record = xdr.DiagnosticEvent.fromXdr(raw, 'base64');
      const event = record.event;
      if (event.type.name !== 'diagnostic') continue;
      const [topic, arg, method] = event.body.v0.topics;
      if (topic?.type !== 'scvSymbol') continue;
      if (topic.value === 'fn_call') {
        if (
          arg?.type !== 'scvBytes' ||
          method?.type !== 'scvSymbol' ||
          frames.length >= 128 ||
          stack.length >= 32 ||
          !record.inSuccessfulContractCall
        )
          return [];
        const contract = StrKey.encodeContract(Buffer.from(arg.bytes.value));
        const fn = method.value;
        const id = prefix + '-' + frames.length;
        const parent = stack.at(-1);
        if (
          parent &&
          (!event.contractId ||
            StrKey.encodeContract(Buffer.from(event.contractId.value)) !== parent.contract)
        )
          return [];
        frames.push({
          id,
          depth: stack.length,
          label: contract + ' · ' + fn,
          ...(parent ? { parentId: parent.id } : {}),
        });
        stack.push({ id, contract, fn });
      } else if (topic.value === 'fn_return') {
        const frame = stack.pop();
        if (
          !record.inSuccessfulContractCall ||
          !frame ||
          arg?.type !== 'scvSymbol' ||
          arg.value !== frame.fn ||
          !event.contractId ||
          StrKey.encodeContract(Buffer.from(event.contractId.value)) !== frame.contract
        )
          return [];
      }
    }
  } catch {
    return [];
  }
  return stack.length ? [] : frames;
}
