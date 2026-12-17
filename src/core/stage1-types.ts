// Only the fields used by the local inspector cross the browser boundary.
export interface StageCheck {
  id: string;
  description: string;
  pass: boolean;
  readings: Record<string, string>;
}

export interface StageLog {
  at: string;
  source: string;
  text: string;
  level: 'info' | 'pass' | 'warn' | 'error';
}

export interface ManualInputs {
  setValue: string;
  addValue: string;
}

export interface StageRun {
  manual?: ManualInputs;
  nextPhase?: number;
  expiresAt?: string;
  logs?: StageLog[];
  runId: string;
  startedAt: string;
  finishedAt?: string;
  phase: number;
  status: 'running' | 'pass' | 'fail' | 'stopped';
  checks: StageCheck[];
  receipts: { worker: string; action: string; hash: string }[];
  message?: string;
}

export interface StageSnapshot {
  enabled: boolean;
  lastPassed?: StageRun;
  run: StageRun | null;
}
