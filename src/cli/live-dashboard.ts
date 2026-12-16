import type { CheckpointReport } from '../core/checkpoint1.js';
import type { CheckpointEvent } from '../core/checkpoint-events.js';

interface WorkerView {
  role: string;
  containerId: string;
  relayContainerId: string;
  networkDockerId: string;
  latestLedger: number;
  protocolVersion: number;
  version: string;
  publishedPorts: string;
}

interface StateView {
  worker: string;
  label: string;
  value: string;
  contractId?: string;
  receipt?: string;
}

interface CheckView {
  id: string;
  description: string;
  expected: unknown;
  observed: unknown;
  pass: boolean;
}

interface ReceiptView {
  worker: string;
  action: string;
  hash: string;
  ledger: number | null;
}

interface RelayView {
  method: string;
  decision: 'allow' | 'deny';
  forwarded: boolean;
  reason: string;
}

interface RelayAuditView {
  allowedMethods: string[];
  deniedWriteEvents: number;
  deniedWriteForwarded: boolean;
  upstream: string | null;
}

interface TeardownView {
  target: string;
  workerRemoved: boolean;
  relayRemoved: boolean;
  networkRemoved: boolean;
  errors: string[];
}

export interface DashboardPaths {
  reportPath: string;
  summaryPath: string;
}

function shortHash(value: string): string {
  return value.length > 12 ? `${value.slice(0, 12)}…` : value;
}

function shortId(value: string): string {
  return value.length > 12 ? value.slice(0, 12) : value;
}

function oneLine(value: unknown, max = 160): string {
  let text: string;
  if (typeof value === 'string') text = value;
  else {
    try {
      text = JSON.stringify(value) ?? 'null';
    } catch {
      text = String(value);
    }
  }
  const flat = text.replace(/\s+/g, ' ');
  return flat.length > max ? `${flat.slice(0, Math.max(0, max - 1))}…` : flat;
}

export class LiveDashboard {
  private readonly plain: boolean;
  private readonly color: boolean;
  private readonly startedAt = Date.now();
  private timer: NodeJS.Timeout | null = null;
  private runId = 'pending';
  private phase: { index: number; total: number; label: string } | null = null;
  private readonly workers = new Map<string, WorkerView>();
  private readonly states: StateView[] = [];
  private readonly checks: CheckView[] = [];
  private readonly receipts: ReceiptView[] = [];
  private readonly relay: RelayView[] = [];
  private relayAudit: RelayAuditView | null = null;
  private readonly teardowns: TeardownView[] = [];

  constructor(options: { plain?: boolean } = {}) {
    this.plain = options.plain ?? !process.stdout.isTTY;
    this.color = !this.plain && !process.env.NO_COLOR;
  }

  start(): void {
    if (this.plain) {
      this.write('[live] SoroBox Checkpoint 1 live run (plain output)\n');
      return;
    }
    this.render(false);
    this.timer = setInterval(() => this.render(false), 500);
    this.timer.unref?.();
  }

  handle(event: CheckpointEvent): void {
    this.update(event);
    if (this.plain) this.printPlain(event);
    else this.render(false);
  }

  finish(report: CheckpointReport, paths: DashboardPaths): void {
    this.stopTimer();
    const passed = report.checks.filter((check) => check.pass).length;
    if (this.plain) {
      this.write(
        `\n[live] finished: ${report.disposition.toUpperCase()} (${passed}/${report.checks.length} checks)\n`,
      );
      this.write(`[live] run: ${report.runId}\n`);
      this.write(`[live] report: ${paths.reportPath}\n`);
      this.write(`[live] summary: ${paths.summaryPath}\n`);
      return;
    }
    this.render(true, paths);
  }

  fail(error: Error, paths?: DashboardPaths): void {
    this.stopTimer();
    const detail = (error as Error & { detail?: unknown }).detail;
    if (this.plain) {
      this.write(`\n[live] FAILED: ${error.message}\n`);
      if (detail !== undefined) this.write(`[live] detail: ${oneLine(detail, 1600)}\n`);
      if (paths) {
        this.write(`[live] report: ${paths.reportPath}\n`);
        this.write(`[live] summary: ${paths.summaryPath}\n`);
      }
      return;
    }
    const lines = this.buildLines(true, undefined, true);
    lines.push('', this.paint('red', `FAILED: ${error.message}`));
    if (detail !== undefined) lines.push(this.paint('dim', `Detail: ${oneLine(detail, 1200)}`));
    if (paths) {
      lines.push(`Report:  ${paths.reportPath}`);
      lines.push(`Summary: ${paths.summaryPath}`);
    }
    this.clear();
    this.write(`${lines.join('\n')}\n`);
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private elapsed(): string {
    return ((Date.now() - this.startedAt) / 1000).toFixed(1);
  }

  private update(event: CheckpointEvent): void {
    switch (event.type) {
      case 'run-start':
        this.runId = event.runId;
        break;
      case 'phase':
        this.phase = {
          index: event.index,
          total: event.total,
          label: `${event.label}${event.detail ? ` (${event.detail})` : ''}`,
        };
        break;
      case 'worker':
        this.workers.set(event.role, {
          role: event.role,
          containerId: event.containerId,
          relayContainerId: event.relayContainerId,
          networkDockerId: event.networkDockerId,
          latestLedger: event.latestLedger,
          protocolVersion: event.protocolVersion,
          version: event.version,
          publishedPorts: event.publishedPorts,
        });
        break;
      case 'state':
        this.states.push({
          worker: event.worker,
          label: event.label,
          value: event.value,
          contractId: event.contractId,
          receipt: event.receipt,
        });
        break;
      case 'check':
        this.checks.push({
          id: event.id,
          description: event.description,
          expected: event.expected,
          observed: event.observed,
          pass: event.pass,
        });
        break;
      case 'receipt':
        this.receipts.push({
          worker: event.worker,
          action: event.action,
          hash: event.hash,
          ledger: event.ledger,
        });
        break;
      case 'relay':
        this.relay.push({
          method: event.method,
          decision: event.decision,
          forwarded: event.forwarded,
          reason: event.reason,
        });
        break;
      case 'relay-audit':
        this.relayAudit = {
          allowedMethods: event.allowedMethods,
          deniedWriteEvents: event.deniedWriteEvents,
          deniedWriteForwarded: event.deniedWriteForwarded,
          upstream: event.upstream,
        };
        break;
      case 'teardown':
        this.teardowns.push({
          target: event.target,
          workerRemoved: event.workerRemoved,
          relayRemoved: event.relayRemoved,
          networkRemoved: event.networkRemoved,
          errors: event.errors,
        });
        break;
      case 'info':
        break;
    }
  }

  private printPlain(event: CheckpointEvent): void {
    const time = event.at.slice(11, 19);
    switch (event.type) {
      case 'run-start':
        this.write(`[${time}] run ${event.runId} started\n`);
        break;
      case 'phase':
        this.write(
          `\n[${time}] phase ${event.index}/${event.total} ${event.label}${
            event.detail ? ` (${event.detail})` : ''
          }\n`,
        );
        break;
      case 'worker':
        this.write(
          `[${time}] worker ${event.role}: container=${event.containerId} relay=${event.relayContainerId} ` +
            `network=${event.networkDockerId} ledger=${event.latestLedger} protocol=${event.protocolVersion} ` +
            `fork=${event.version} ports=${event.publishedPorts || 'none'}\n`,
        );
        break;
      case 'state':
        this.write(
          `[${time}] state ${event.worker} ${event.label} = ${event.value}` +
            `${event.receipt ? ` (receipt ${event.receipt})` : ''}` +
            `${event.contractId ? ` contract=${event.contractId}` : ''}\n`,
        );
        break;
      case 'check':
        this.write(
          `[${time}] ${event.pass ? 'PASS' : 'FAIL'} ${event.id} | expected=${oneLine(
            event.expected,
            160,
          )} observed=${oneLine(event.observed, 220)}\n`,
        );
        break;
      case 'receipt':
        this.write(
          `[${time}] receipt ${event.worker} ${event.action} ${event.hash} ledger=${event.ledger ?? 'n/a'}\n`,
        );
        break;
      case 'relay':
        this.write(
          `[${time}] relay ${event.decision.toUpperCase()} ${event.method} forwarded=${event.forwarded} ` +
            `reason=${oneLine(event.reason, 160)}\n`,
        );
        break;
      case 'relay-audit':
        this.write(
          `[${time}] relay-audit allowed=[${event.allowedMethods.join(', ')}] ` +
            `deniedWrites=${event.deniedWriteEvents} deniedForwarded=${event.deniedWriteForwarded} ` +
            `upstream=${event.upstream ?? 'none'}\n`,
        );
        break;
      case 'teardown':
        this.write(
          `[${time}] teardown ${event.target}: workerRemoved=${event.workerRemoved} ` +
            `relayRemoved=${event.relayRemoved} networkRemoved=${event.networkRemoved} ` +
            `errors=${event.errors.length}\n`,
        );
        break;
      case 'info':
        this.write(`[${time}] ${event.message}\n`);
        break;
    }
  }

  private buildLines(final: boolean, paths?: DashboardPaths, forceFail = false): string[] {
    const lines: string[] = [];
    lines.push(this.paint('bold', 'SoroBox Checkpoint 1 — private Soroban execution & isolation'));
    const phaseText = this.phase
      ? `phase ${this.phase.index}/${this.phase.total}  ${this.phase.label}`
      : 'starting';
    lines.push(
      `${this.paint('cyan', this.runId)}  ${this.paint('dim', `elapsed ${this.elapsed()}s`)}  ${phaseText}`,
    );
    lines.push(
      this.paint(
        'dim',
        'Authorization: trusted  |  Private backend: soroban-fork  |  Public access: read-only',
      ),
    );
    lines.push('');

    lines.push(this.paint('bold', 'Workers'));
    if (this.workers.size === 0) lines.push(this.paint('dim', '  starting...'));
    for (const role of ['a', 'b', 'a-reset']) {
      const worker = this.workers.get(role);
      if (!worker) continue;
      const label = role === 'a' ? 'A' : role === 'b' ? 'B' : 'A reset';
      lines.push(
        `  ${label.padEnd(8)} container ${shortId(worker.containerId)}  relay ${shortId(
          worker.relayContainerId,
        )}  net ${shortId(worker.networkDockerId)}  ledger ${worker.latestLedger}  protocol ${
          worker.protocolVersion
        }  fork ${worker.version}  ports ${worker.publishedPorts || 'none'}`,
      );
    }
    lines.push('');

    lines.push(this.paint('bold', 'State'));
    if (this.states.length === 0) lines.push(this.paint('dim', '  no reads yet'));
    for (const state of this.states) {
      const receipt = state.receipt ? `  receipt ${shortHash(state.receipt)}` : '';
      const contract = state.contractId ? `  contract ${shortHash(state.contractId)}` : '';
      lines.push(
        `  ${state.worker.padEnd(7)} ${state.label.padEnd(26)} = ${this.paint(
          'green',
          state.value,
        )}${receipt}${contract}`,
      );
    }
    lines.push('');

    lines.push(this.paint('bold', 'Relay / containment'));
    if (this.relay.length === 0 && !this.relayAudit) {
      lines.push(this.paint('dim', '  no relay events yet'));
    }
    for (const event of this.relay) {
      const color = event.decision === 'deny' ? 'red' : 'green';
      lines.push(
        `  ${this.paint(color, event.decision.toUpperCase())} ${event.method}  forwarded=${
          event.forwarded
        }  ${oneLine(event.reason, 110)}`,
      );
    }
    if (this.relayAudit) {
      lines.push(
        `  audit allowed=[${this.relayAudit.allowedMethods.join(', ')}] deniedWrites=${
          this.relayAudit.deniedWriteEvents
        } deniedForwarded=${this.relayAudit.deniedWriteForwarded}`,
      );
    }
    lines.push('');

    lines.push(this.paint('bold', 'Receipts (private Fork references)'));
    if (this.receipts.length === 0) lines.push(this.paint('dim', '  no receipts yet'));
    for (const receipt of this.receipts) {
      lines.push(
        `  ${receipt.worker.padEnd(7)} ${receipt.action.padEnd(16)} ${shortHash(
          receipt.hash,
        )}  ledger ${receipt.ledger ?? 'n/a'}`,
      );
    }
    lines.push('');

    const passed = this.checks.filter((check) => check.pass).length;
    const failed = this.checks.length - passed;
    lines.push(
      this.paint(
        'bold',
        `Checks ${passed}/${this.checks.length} passed${failed ? `, ${failed} failed` : ''}`,
      ),
    );
    if (this.checks.length === 0) lines.push(this.paint('dim', '  no checks yet'));
    const rows = process.stdout.rows || 45;
    const maxChecks = final ? this.checks.length : Math.max(4, rows - 28);
    const shown = this.checks.slice(-maxChecks);
    if (!final && this.checks.length > shown.length) {
      lines.push(this.paint('dim', `  ... ${this.checks.length - shown.length} earlier checks shown above`));
    }
    const observedWidth = Math.max(30, (process.stdout.columns || 120) - 45);
    for (const check of shown) {
      const result = check.pass ? this.paint('green', 'PASS') : this.paint('red', 'FAIL');
      lines.push(`  ${result} ${check.id.padEnd(32)} ${oneLine(check.observed, observedWidth)}`);
    }

    if (final) {
      lines.push('');
      const teardownSummary =
        this.teardowns.length === 0
          ? 'n/a'
          : this.teardowns
              .map(
                (teardown) =>
                  `${teardown.target}:${
                    teardown.workerRemoved && teardown.relayRemoved && teardown.networkRemoved
                      ? 'clean'
                      : 'CHECK'
                  }`,
              )
              .join(' ');
      lines.push(this.paint('bold', `Teardown: ${teardownSummary}`));
      const verdict = !forceFail && failed === 0 ? this.paint('green', 'PASS') : this.paint('red', 'FAIL');
      lines.push(this.paint('bold', `Disposition: ${verdict}`));
      if (paths) {
        lines.push(`Report:  ${paths.reportPath}`);
        lines.push(`Summary: ${paths.summaryPath}`);
      }
    }
    return lines;
  }

  private render(final: boolean, paths?: DashboardPaths): void {
    this.clear();
    this.write(`${this.buildLines(final, paths).join('\n')}\n`);
  }

  private clear(): void {
    this.write('\x1b[2J\x1b[H');
  }

  private paint(code: string, text: string): string {
    if (!this.color) return text;
    const codes: Record<string, string> = {
      bold: '1',
      dim: '2',
      red: '31',
      green: '32',
      yellow: '33',
      cyan: '36',
      magenta: '35',
    };
    return `\x1b[${codes[code] ?? '0'}m${text}\x1b[0m`;
  }

  private write(text: string): void {
    process.stdout.write(text);
  }
}
