export interface HistoryLedgerHeader {
  sequence: number;
  id: string;
  closeTime: string;
  protocol: number;
  networkPassphrase: string;
  networkId: string;
  hash?: string;
  headerXdr?: string;
}

export interface HistoryLedgerRecord {
  header: HistoryLedgerHeader;
  entries: Array<{
    key: string;
    entry: string | null;
    liveUntilLedgerSeq?: number;
    lastModifiedLedgerSeq?: number;
  }>;
  provenance: {
    source: string;
    contract?: string;
    observedAt: string;
    method: string;
  };
}

export interface HistoryDataset {
  format: 'sorobox-history';
  version: 1;
  network: { name: string; passphrase: string; networkId: string; rpcUrl: string };
  continuity: 'contiguous' | 'sparse';
  verification: 'local-validated-dataset';
  ledgers: HistoryLedgerRecord[];
  contentHash: string;
}
