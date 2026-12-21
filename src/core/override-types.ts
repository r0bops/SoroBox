export type OverrideKind = 'contract-storage' | 'native-xlm' | 'sep41-token' | 'classic-credit' | 'lifetime';
export type OverrideDurability = 'persistent' | 'temporary' | 'instance';

export type OverrideRequest =
  | { kind: 'classic-credit'; actor: string; issuer: string; code: string; amountStroops: string; creditLimit?: string; authorized?: boolean }
  | { kind: 'lifetime'; entryId: string; restore: boolean; liveUntilLedgerSeq: number }
  | {
      kind: 'contract-storage';
      contract: string;
      keyXdr: string;
      valueXdr: string | null;
      durability: OverrideDurability;
      liveUntilLedgerSeq?: number;
    }
  | {
      kind: 'native-xlm';
      actor: string;
      amountStroops: string;
    }
  | {
      kind: 'sep41-token';
      contract: string;
      address: string;
      amount: string;
      tokenKind?: 'sep41' | 'sac';
    };
