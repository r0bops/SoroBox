# Suite fixtures

- `deposit.scenario.json` — the saved deposit scenario pinned by the reference suite (artifact SHA-256 `2ee2be87b10a3cffa7e32da43d2736a804108fb44a2b72522f723d37b4550823`).
- `deposits.suite.json` — the five-row deposit boundary matrix. Contract error codes: 1 NegativeAmount, 2 ZeroAmount, 3 InsufficientBalance.

The scenario uses an independently reset balance of 100 on a fresh private worker per case. Rows expecting rejection are executed as simulation-only negative probes so state stays unchanged.
