// Shared JSON policy types for browser and Node report comparisons.
export interface ManifestBudgetRule {
  absolute?: string;
  percent?: string;
  unit: string;
}

export interface ManifestPolicy {
  version: 1;
  failOnNewFailures?: boolean;
  allowChangedAssertions?: boolean;
  allowChangedOutputs?: boolean;
  allowStorageChanges?: boolean;
  allowAuthChanges?: boolean;
  budgets?: {
    fee?: ManifestBudgetRule;
    cpuInsns?: ManifestBudgetRule;
    memBytes?: ManifestBudgetRule;
  };
}
