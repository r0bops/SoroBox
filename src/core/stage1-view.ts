import { localHeaders, localRequest } from './local-api.js';
import { ManualSession, ManualStop, parseInputs } from './manual-stage1.js';
import { eventLog, withLogs } from './stage1-logs.js';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CheckpointReport } from './checkpoint1.js';
import type { CheckpointEvent } from './checkpoint-events.js';
import type { ManualInputs, StageCheck, StageRun, StageSnapshot } from './stage1-types.js';

type Runner = (
  onEvent: (event: CheckpointEvent) => void,
  manual?: ManualSession,
) => Promise<CheckpointReport>;
type Check = Pick<CheckpointReport['checks'][number], 'id' | 'description' | 'observed' | 'pass'>;

// Never send raw evidence, error strings, project paths or worker configuration.
function projectCheck({ id, description, observed, pass }: Check, inputs?: ManualInputs): StageCheck {
  const readings: Record<string, string> = {};
  function read(label: string, value: unknown) {
    if (typeof value === 'string' && /^\d{1,20}$/.test(value)) readings[label] = value;
  }
  const data = observed as Record<string, unknown> | null;
  switch (id) {
    case 'state.a.initial':
      read('Initial read', observed);
      break;
    case 'simulation.no_mutation':
      read('After simulate', observed);
      break;
    case 'apply.visible':
      read('After set(' + (inputs?.setValue ?? 42) + ')', observed);
      break;
    case 'apply.sequential_state':
      read('After add(' + (inputs?.addValue ?? 8) + ')', data?.nextRead);
      break;
    case 'isolation.second_worker':
      read('Worker A', data?.workerA);
      read('Worker B', data?.workerB);
      break;
    case 'reset.initial_state':
      read('After reset', data?.state);
      break;
  }
  return { id, description, pass, readings };
}

function addReceipt(run: StageRun, worker: string, action: string, receipt: unknown) {
  const hash = (receipt as { hash?: unknown } | undefined)?.hash;
  if (typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)) run.receipts.push({ worker, action, hash });
}

export function projectReport(report: CheckpointReport): StageRun {
  if (report.schemaVersion !== 1 || report.checkpoint !== 1 || !['pass', 'fail'].includes(report.disposition))
    throw Error('Unsupported checkpoint report');
  const manual = parseInputs(report.manual?.setValue, report.manual?.addValue);
  const run: StageRun = {
    manual,
    runId: report.runId,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt,
    status: report.disposition,
    phase: report.phaseIndex ?? 0,
    logs: report.logs,
    checks: report.checks.map((check) => projectCheck(check, manual)),
    receipts: [],
  };
  const { deployA, deployB, set, add, resetDeploy } = report.receipts;
  function deployment(worker: string, entry: unknown) {
    const deploy = entry as Record<string, unknown> | undefined;
    addReceipt(run, worker, 'upload', deploy?.upload);
    addReceipt(run, worker, 'deploy', deploy?.deploy);
  }
  deployment('A', deployA);
  deployment('B', deployB);
  addReceipt(run, 'A', 'apply set(' + (manual?.setValue ?? 42) + ')', set);
  addReceipt(run, 'A', 'apply add(' + (manual?.addValue ?? 8) + ')', add);
  deployment('A-reset', resetDeploy);
  if (run.status === 'fail') {
    run.message = 'Check the local terminal and artifacts/checkpoint1/summary.md for details.';
    if (/^worker [ab] failed to start/.test(report.error ?? '')) {
      run.phase = 1;
      run.message = report.error?.includes('Connection refused')
        ? 'Worker startup failed. The local worker refused the health check. See the relay logs for upstream errors.'
        : 'Worker startup failed. Check Docker and verify that the read relay can reach Stellar testnet.';
    }
  }
  return run;
}

async function recorded(file: 'report' | 'last-passed' = 'report'): Promise<StageRun | null> {
  try {
    return projectReport(JSON.parse(await readFile('artifacts/checkpoint1/' + file + '.json', 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function permitted(req: IncomingMessage) {
  const host = '127.0.0.1:' + req.socket.localPort;
  return (
    req.socket.remoteAddress === '127.0.0.1' &&
    req.headers.host === host &&
    req.headers.origin === 'http://' + host &&
    !req.headers['transfer-encoding'] &&
    (req.headers['content-length'] ?? '0') === '0'
  );
}

// One server-owned job, independent of browser navigation or disconnects.
// No browser-supplied contracts, destinations, commands or file paths.
export function stage1Middleware(runner?: Runner) {
  let current: StageRun | null = null;
  let session: ManualSession | undefined;
  async function execute(run: StageRun, start: Runner) {
    try {
      const report = await start((event) => {
        const line = eventLog(event);
        if (line) (run.logs ??= []).push(line);
        switch (event.type) {
          case 'run-start':
            run.runId = event.runId;
            run.startedAt = event.startedAt;
            break;
          case 'phase':
            run.phase = event.index;
            break;
          case 'check':
            run.checks.push(projectCheck(event, run.manual));
            break;
          case 'receipt':
            addReceipt(run, event.worker, event.action, event);
            break;
        }
      }, session);
      Object.assign(run, projectReport(report));
      current = null; // Subsequent GETs also pick up newer terminal runs.
    } catch (error) {
      if (error instanceof ManualStop) {
        run.status = 'stopped';
        run.finishedAt = new Date().toISOString();
        run.message = error.message + ' Cleanup finished. Your last report is unchanged.';
        return;
      }
      console.error('Stage 1 stopped', error);
      const saved = await recorded().catch(() => null);
      if (saved && saved.runId === run.runId) {
        current = null;
        return;
      }
      run.status = 'fail';
      run.finishedAt = new Date().toISOString();
      run.message = 'The test stopped. Check Docker, the setup prerequisites and the server terminal.';
    } finally {
      session = undefined;
    }
  }

  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url !== '/api/stage1' && req.url !== '/api/checkpoint') return next();
    const legacy = req.url === '/api/checkpoint';
    function send(code: number, data: unknown = {}) {
      res.writeHead(code, { ...localHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    }
    if ((req.method === 'GET' || (req.method === 'POST' && runner && !legacy)) && !localRequest(req)) {
      req.resume();
      return send(403);
    }
    if (req.method === 'POST' && runner && !legacy) {
      if (!permitted(req)) return send(403);
      const action = req.headers['x-sorobox-action'];
      if (action === 'dismiss') {
        if (current?.status !== 'stopped' || req.headers['x-sorobox-run'] !== current.runId) return send(409);
        current = null;
        return send(202);
      }
      if (action === 'advance' || action === 'stop') {
        const accepted = session?.respond(
          req.headers['x-sorobox-run'],
          req.headers['x-sorobox-phase'],
          action === 'stop',
        );
        return send(accepted ? 202 : 409);
      }
      if (action !== 'checkpoint1' && action !== 'manual') return send(403);
      if (current?.status === 'running') return send(409);
      const manual =
        action === 'manual'
          ? parseInputs(req.headers['x-sorobox-set'], req.headers['x-sorobox-add'])
          : undefined;
      if (action === 'manual' && !manual) return send(400);
      current = {
        manual,
        runId: '',
        startedAt: new Date().toISOString(),
        phase: 0,
        status: 'running',
        checks: [],
        receipts: [],
      };
      if (manual) session = new ManualSession(current, manual);
      void execute(current, runner);
      return send(202);
    }
    if (req.method !== 'GET') return send(405);
    try {
      if (legacy) {
        const run = await recorded();
        if (!run) return send(404);
        return send(200, {
          runId: run.runId,
          disposition: run.status,
          finishedAt: run.finishedAt,
          hashes: run.receipts.map((r) => r.hash),
          checks: run.checks.map(({ description, pass }) => ({ description, pass })),
        });
      }
      const snapshot: StageSnapshot = { enabled: !!runner, run: current ?? (await recorded()) };
      if (snapshot.run) snapshot.run = await withLogs(snapshot.run);
      if (snapshot.run?.status === 'fail') {
        const previous = await recorded('last-passed').catch(() => null);
        if (previous?.status === 'pass') snapshot.lastPassed = await withLogs(previous);
      }
      send(200, snapshot);
    } catch {
      send(500);
    }
  };
}
