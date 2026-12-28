import type { Scenario } from '../src/core/lab-types';
import { send, data, box, btn, alertBox, warn, field, input, select } from './lab-controls';
import { reviewSuiteBuild } from '../src/core/release-review';
import { parseMachineReport } from '../src/core/reports';
import { evaluateRegressionPolicy } from '../src/core/policy';
import { openOfflineStarter } from './projects';
import { currentSandbox, isDemoWorkspace, navigateWorkspace } from './routes';
import { projectFetch } from './storage';
import { create, openPanel, panel, notify } from './ui';
import {
  boundaryRows,
  expandSuite,
  parseCsv,
  parseJsonExact,
  parseSuiteJson,
  scalarToTyped,
  type SuiteBinding,
  type SuiteCase,
  type SuiteDefinition,
  type SuiteJob,
} from '../src/core/suite';

function record(value: unknown): Record<string, unknown> {
  return (value ?? {}) as Record<string, unknown>;
}

function downloadText(name: string, text: string, type: string) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = create('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function suiteRequest(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!data.csrf) await send('listSuites', {});
  const response = await projectFetch('/api/playground/suites', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SoroBox-Session': data.csrf! },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    const error = record(result.error);
    throw Error(String(error.message ?? 'Suite request failed.') + (error.recovery ? ' ' + String(error.recovery) : ''));
  }
  return result;
}

export function scenarioSuite(source?: Scenario) {
  const scenarios = source ? [source] : data.scenarios;
  if (!scenarios.length) return notify('Save a scenario in Playground first.');
  openPanel('Create test suite', 'Pin a saved revision and its inputs as the first case. Each case runs on a fresh private worker.');
  const scenario = select(scenarios.map((s, i) => [String(i), s.name + ' · revision ' + s.version]));
  const name = input();
  const variable = select([]);
  const inputs: Array<{ binding: SuiteBinding; value: string }> = [];
  function suggest() {
    const selected = scenarios[Number(scenario.value)];
    name.value = (selected.name + ' checks').slice(0, 120);
    inputs.length = 0;
    variable.replaceChildren(new Option('Keep all saved inputs', ''));
    for (const step of selected.steps) {
      for (const [index, arg] of step.args.entries()) {
        if (!('type' in arg) || !/^[iu]\d+$/.test(arg.type) || !scalarToTyped(arg.type, arg.value).ok) continue;
        const binding = { name: 'value', type: arg.type, stepId: step.id, path: ['args', index] };
        variable.add(new Option(step.fn + ' · argument ' + (index + 1) + ' · ' + arg.type + ' = ' + arg.value, String(inputs.length)));
        inputs.push({ binding, value: String(arg.value) });
      }
    }
    variable.disabled = !inputs.length;
  }
  scenario.onchange = suggest;
  suggest();
  const error = alertBox();
  const save = btn('Create suite', async () => {
    const selected = scenarios[Number(scenario.value)];
    const input = variable.value === '' ? undefined : inputs[Number(variable.value)];
    const suite: SuiteDefinition = {
      format: 'sorobox-suite', version: 1, id: 'suite-' + crypto.randomUUID(),
      name: name.value.trim(), revision: 1,
      policy: { isolation: 'fresh', parallelism: 1, failFast: false },
      entries: [{
        id: 'scenario', scenario: { id: selected.id, revision: selected.version },
        bindings: input ? [input.binding] : [],
        cases: [{ id: 'saved-inputs', values: input ? { value: input.value } : {} }],
      }],
    };
    save.disabled = true;
    try {
      await suiteRequest({ action: 'saveSuite', suite });
      panel.close();
      navigateWorkspace('suites');
      notify('Suite saved.');
    } catch (e) {
      warn(error, e);
      save.disabled = false;
    }
  }, 'primary');
  panel.append(field('Saved scenario', scenario), field('Suite name', name),
    field('Vary an integer input', variable, 'Optional. Bind a numeric argument to the value column, then add boundary rows in Test suites.'),
    error, save);
}

function suiteKey(entryId: string, caseId: string) {
  return `${entryId}/${caseId}`;
}

function statusCounts(job: SuiteJob | undefined) {
  if (!job) return '';
  return (['passed', 'failed', 'invalid', 'blocked', 'interrupted', 'cancelled', 'skipped'] as const)
    .filter((state) => job.counts[state] > 0)
    .map((state) => `${state} ${job.counts[state]}`)
    .join(' · ');
}

function reviveExact(value: unknown): unknown {
  if (value && typeof value === 'object' && (value as { constructor?: { name?: string } }).constructor?.name === 'ExactNumber') {
    return (value as { lexeme: string }).lexeme;
  }
  if (Array.isArray(value)) return value.map(reviveExact);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = reviveExact(item);
    return out;
  }
  return value;
}

export function suitesView(reviewBuild?: string) {
  const root = box('lab suites-view');
  const error = alertBox();
  const status = box('lab-note');
  status.setAttribute('role', 'status');
  const content = box('lab-stack');
  root.append(error, status, content);
  let suites: Array<{ suite: SuiteDefinition; hash: string; updated: string }> = [];
  let jobs: SuiteJob[] = [];
  const source = create('select');
  source.setAttribute('aria-label', 'Suite data source');
  source.append(new Option('Live testnet reads', 'live'), new Option('Capture testnet reads', 'capture'), new Option('Offline replay', 'offline'));
  const offlineStarter = currentSandbox().offlineStarter;
  if (offlineStarter) source.value = 'offline';
  let selectedSuiteId = '';
  const selectedCases = new Set<string>();
  let activeJobId = '';
  let pollTimer: number | undefined;
  let loading = false;

  async function load() {
    if (loading) return;
    loading = true;
    try {
      await refreshState();
      if (!root.isConnected) return;
      render();
    } catch (e) {
      warn(error, e);
    } finally {
      loading = false;
    }
  }

  async function refreshState() {
    const result = await send('listSuites', {});
    suites = ((result.suites as Array<{ suite: SuiteDefinition; hash: string; updated: string }> | undefined) ?? [])
      .slice()
      .sort((a, b) => b.updated.localeCompare(a.updated));
    jobs = ((result.jobs as SuiteJob[] | undefined) ?? []).slice();
    if (!selectedSuiteId || !suites.some((item) => item.suite.id === selectedSuiteId))
      selectedSuiteId = suites[0]?.suite.id ?? '';
    const active = activeJobId ? jobs.find((job) => job.id === activeJobId) : undefined;
    if (active && ['queued', 'running'].includes(active.status)) {
      status.textContent = `Suite job ${active.status}: ${active.counts.passed}/${active.totalCases} passed · ${statusCounts(active)}`;
    } else if (active) {
      status.textContent = `Suite job ${active.status} · ${statusCounts(active)}`;
    } else status.textContent = '';
  }

  function currentSuite() {
    return suites.find((item) => item.suite.id === selectedSuiteId)?.suite;
  }

  function latestJobFor(suiteId: string, revision: number): SuiteJob | undefined {
    return jobs.find((job) => job.suiteId === suiteId && job.suiteRevision === revision);
  }

  function watchJob(jobId: string) {
    activeJobId = jobId;
    if (pollTimer) window.clearTimeout(pollTimer);
    const poll = async () => {
      if (!root.isConnected) return;
      try {
        const result = await send('jobStatus', { jobId });
        const job = result.job as SuiteJob;
        const index = jobs.findIndex((item) => item.id === job.id);
        if (index >= 0) jobs[index] = job;
        else jobs.unshift(job);
        if (root.isConnected) render();
        if (['queued', 'running'].includes(job.status))
          pollTimer = window.setTimeout(() => void poll(), 1200);
        else {
          activeJobId = job.id;
          notify(`Suite job ${job.status}.`);
          void load();
        }
      } catch (e) {
        warn(error, e);
      }
    };
    void poll();
  }

  function openImportSuite() {
    const picker = create('input');
    picker.type = 'file';
    picker.accept = '.json,application/json';
    picker.hidden = true;
    document.body.append(picker);
    picker.onchange = async () => {
      const file = picker.files?.[0];
      picker.remove();
      if (!file) return;
      try {
        if (file.size > 1024 * 1024) throw Error('Suite files are limited to 1 MiB.');
        const suite = parseSuiteJson(await file.text());
        openPanel(
          'Import suite revision',
          `${suite.name} · ${suite.id}@${suite.revision} · ${suite.entries.length} entry(ies) · ${suite.entries.reduce((n, entry) => n + entry.cases.length, 0)} case(s)`,
        );
        panel.append(
          create('p', 'Pins are validated against saved scenario revisions and artifact interfaces before any worker is allocated.'),
          create('pre', JSON.stringify(suite, null, 2)),
        );
        const message = alertBox();
        const save = btn('Validate and save suite', async () => {
          save.disabled = true;
          try {
            await suiteRequest({ action: 'saveSuite', suite });
            panel.close();
            notify('Suite revision saved.');
            selectedSuiteId = suite.id;
            await load();
          } catch (e) {
            warn(message, e);
            save.disabled = false;
          }
        });
        panel.append(message, box('actions', btn('Cancel', () => panel.close()), save));
      } catch (e) {
        openPanel('Suite could not be imported');
        warn(panel, e);
      }
    };
    picker.click();
  }

  async function reviewCandidate(suite: SuiteDefinition) {
    try {
      const { aliases, builds } = await send('suiteTargets', { suiteId: suite.id, revision: suite.revision }) as {
        aliases: string[]; builds: { sha256: string; fileName: string }[];
      };
      if (!root.isConnected) return;
      openPanel('Test a candidate build', suite.name + ' · revision ' + suite.revision + ' · ' + source.selectedOptions[0]!.text);
      if (!aliases.length || !builds.length) {
        panel.append(create('p', 'This suite needs a shared local deployment alias and a deployable WASM. Check Contracts and the pinned scenario setups.'));
        return;
      }
      const alias = select(aliases.map((name) => [name, name]));
      const artifact = select([['', 'Choose a registered build…'], ...builds.map(({ sha256, fileName }): [string, string] =>
        [sha256, fileName + ' · ' + sha256.slice(0, 12)])], reviewBuild);
      const digest = create('code', artifact.value);
      const launch = btn('Run candidate', () => {
        if (!artifact.value) return;
        panel.close();
        startSuiteRun(suite, undefined, { alias: alias.value, sha256: artifact.value });
      }, 'primary');
      const refresh = () => {
        launch.disabled = !artifact.value;
        digest.textContent = artifact.value;
      };
      artifact.onchange = refresh;
      refresh();
      panel.append(
        field('Deployment alias', alias), field('Candidate WASM', artifact), digest,
        create('p', 'This runs all cases with the selected build. The saved scenario, current version and baseline stay unchanged.'),
        create('p', 'For a release check, capture all baseline cases first. Switch to Offline replay and run all baseline cases, then run this candidate. Both jobs must use the same captures.'),
        box('actions lab-actions', btn('Cancel', () => panel.close()), launch),
      );
    } catch (e) { warn(error, e); }
  }

  function startSuiteRun(suite: SuiteDefinition, cases?: string[], candidate?: SuiteJob['candidate']) {
    if (suite.policy.isolation === 'checkpoint' && source.value !== 'live') {
      error.textContent = 'Checkpoint isolation can read uncached data from testnet. Choose Live testnet reads or switch case isolation to Fresh.';
      return;
    }
    if (!cases || cases.length) {
      // cases undefined means all; empty array prevented by caller
    } else {
      error.textContent = 'Select at least one case to run.';
      return;
    }
    error.textContent = '';
    void (async () => {
      try {
        const result = await send('startSuite', {
          source: source.value,
          ...(candidate ? { candidate } : {}),
          suiteId: suite.id,
          revision: suite.revision,
          ...(cases ? { cases } : {}),
        });
        const job = result.job as SuiteJob;
        const index = jobs.findIndex((item) => item.id === job.id);
        if (index >= 0) jobs[index] = job;
        else jobs.unshift(job);
        activeJobId = job.id;
        render();
        watchJob(job.id);
      } catch (e) {
        warn(error, e);
      }
    })();
  }

  function editIsolation(suite: SuiteDefinition) {
    openPanel('Case isolation', suite.name + ' · revision ' + suite.revision);
    const isolation = select([['fresh', 'Fresh deployment per case'], ['checkpoint', 'Restore deployment checkpoint']], suite.policy.isolation);
    const message = alertBox();
    const apply = btn('Save new revision', async () => {
      apply.disabled = true;
      try {
        const next = structuredClone(suite);
        next.revision++;
        next.policy.isolation = isolation.value === 'checkpoint' ? 'checkpoint' : 'fresh';
        await suiteRequest({ action: 'saveSuite', suite: next });
        if (next.policy.isolation === 'checkpoint') source.value = 'live';
        panel.close();
        selectedSuiteId = next.id;
        await load();
        notify('Saved isolation in revision ' + next.revision + '.');
      } catch (e) { warn(message, e); apply.disabled = false; }
    }, 'primary');
    isolation.onchange = () => { apply.disabled = isolation.value === suite.policy.isolation; };
    apply.disabled = true;
    panel.append(field('Starting state', isolation),
      create('p', 'Fresh deploys every case independently. Use it for captures, offline replay and relay faults.'),
      create('p', 'Checkpoint deploys once per suite entry. Each case starts from that same private state and runs its own setup, steps and teardown. Uncached reads can reach live testnet.'),
      message, box('actions lab-actions', btn('Cancel', () => panel.close()), apply));
  }

  function reviewCandidateJob(job: SuiteJob) {
    const pin = job.candidate!;
    openPanel('Review candidate', pin.alias + ' · ' + pin.sha256.slice(0, 12) + '…');
    const baselines = jobs.filter(item => item.suiteHash === job.suiteHash && !item.candidate &&
      item.source === 'offline' && item.status === 'passed' && item.cases.length === job.cases.length &&
      item.cases.every(c => c.state === 'passed' && job.fixtures?.[c.key]?.hash &&
        job.fixtures[c.key]!.hash === item.fixtures?.[c.key]?.hash));
    if (job.source !== 'offline' || !baselines.length) {
      panel.append(create('p', 'A release check needs a passing offline baseline and a candidate on the same captures.'),
        create('p', 'Choose Fresh isolation. Capture all baseline cases. Select Offline replay, run all baseline cases, then test the candidate build again.'));
      return;
    }
    const baseline = select(baselines.map(item => [item.id, new Date(item.startedAt).toLocaleString() + ' · ' + item.id.slice(0, 12)]));
    const result = box('lab-stack');
    result.setAttribute('role', 'status');
    const compare = btn('Check release', async () => {
      compare.disabled = true;
      baseline.disabled = true;
      result.replaceChildren();
      try {
        const get = async (jobId: string) => parseMachineReport((await send('suiteReport', { jobId })).report);
        const [a, b] = await Promise.all([get(baseline.value), get(job.id)]);
        const review = reviewSuiteBuild(a, b, pin);
        result.append(create('strong', 'Release check · ' + review.status.toUpperCase()), create('p', review.message),
          create('p', review.policy.summary));
        for (const item of review.policy.violations.slice(0, 10)) result.append(create('p', item.message));
        for (const item of review.policy.unevaluable.slice(0, 10)) result.append(create('p', item.caseKey + ' · ' + item.reason));
        result.append(btn('Download review', () => downloadText('candidate-review.json', JSON.stringify({
          baseline: a.id, candidate: b.id, pin, fixtures: job.fixtures, ...review,
        }, null, 2), 'application/json')));
      } catch (e) {
        result.textContent = e instanceof Error ? e.message : 'Could not review this build.';
      } finally { compare.disabled = false; baseline.disabled = false; }
    }, 'primary');
    baseline.onchange = () => result.replaceChildren();
    panel.append(field('Matching offline baseline', baseline), compare, result);
  }

  function addBoundaryPreview(suite: SuiteDefinition) {
    const generated = boundaryRows(suite);
    openPanel(
      'Generate boundary cases',
      `${generated.length} deterministic boundary row(s) around zero, type limits and user thresholds. Existing values are deduplicated; review before adding a new suite revision.`,
    );
    panel.append(create('pre', JSON.stringify(generated.slice(0, 30), null, 2)));
    if (generated.length > 30) panel.append(create('p', `…and ${generated.length - 30} more row(s).`));
    const message = alertBox();
    const apply = btn('Add to a new revision', async () => {
      apply.disabled = true;
      try {
        const next: SuiteDefinition = structuredClone(suite);
        next.revision = suite.revision + 1;
        for (const entry of next.entries) {
          const used = new Set(entry.cases.map((item) => item.id));
          const existingValues = new Set(entry.cases.map((item) => JSON.stringify(item.values)));
          let added = 0;
          for (const row of generated.filter((item) => item.values && Object.keys(item.values).length)) {
            if (existingValues.has(JSON.stringify(row.values))) continue;
            let id = row.id.slice(0, 36);
            let suffix = 1;
            while (used.has(id)) id = `${row.id.slice(0, 30)}-b${suffix++}`;
            used.add(id);
            entry.cases.push({ id, values: row.values });
            existingValues.add(JSON.stringify(row.values));
            added++;
            if (added >= 200) break;
          }
        }
        await suiteRequest({ action: 'saveSuite', suite: next });
        panel.close();
        notify(`Saved suite revision ${next.revision} with boundary rows.`);
        selectedSuiteId = next.id;
        await load();
      } catch (e) {
        warn(message, e);
        apply.disabled = false;
      }
    });
    panel.append(message, box('actions', btn('Cancel', () => panel.close()), apply));
  }

  function importRowsDialog(suite: SuiteDefinition) {
    const entry = suite.entries[0];
    if (!entry) return;
    openPanel(
      'Import typed rows',
      'Paste UTF-8 CSV with an explicit header row or a JSON array of row objects. Integer lexemes stay exact; formulas are never evaluated and spreadsheet-like cells are treated as literal text.',
    );
    const area = create('textarea');
    area.rows = 10;
    area.setAttribute('aria-label', 'CSV or JSON rows');
    area.placeholder = `amount\n-1\n0\n1\n100\n101`;
    const preview = box('lab-note');
    preview.setAttribute('role', 'status');
    const message = alertBox();
    let pendingCases: SuiteCase[] | undefined;
    function parseInput() {
      pendingCases = undefined;
      const text = area.value;
      if (!text.trim()) {
        preview.textContent = '';
        return;
      }
      try {
        if (text.trim().startsWith('[') || text.trim().startsWith('{')) {
          const raw = reviveExact(parseJsonExact(text, { bytes: 1024 * 1024, depth: 16, nodes: 20000, stringBytes: 32768 }));
          const rows = Array.isArray(raw) ? raw : record(raw).rows;
          if (!Array.isArray(rows)) throw Error('JSON import must be an array of row objects.');
          const cases: SuiteCase[] = [];
          rows.forEach((row, index) => {
            if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error(`Row ${index + 1} must be an object.`);
            const source = row as Record<string, unknown>;
            const values: Record<string, string | number | boolean | null> = {};
            for (const [key, value] of Object.entries(source)) {
              if (key === 'id') continue;
              if (!entry.bindings.some((binding) => binding.name === key)) continue;
              if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null)
                values[key] = value;
              else throw Error(`Row ${index + 1} column ${key} must be a scalar value.`);
            }
            const rawId = typeof source.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(source.id) ? source.id : `row-${index + 1}`;
            cases.push({ id: rawId, values });
          });
          pendingCases = cases;
          preview.textContent = `Parsed ${cases.length} JSON row(s). First: ${JSON.stringify(cases[0]?.values ?? {})}`;
        } else {
          const table = parseCsv(text);
          const missing = entry.bindings.filter((binding) => !table.headers.includes(binding.name));
          const warnings = table.warnings.map((item) => item.message).join(' ');
          if (table.headers.some((header) => !entry.bindings.some((binding) => binding.name === header) && header !== 'id'))
            preview.textContent = 'Note: columns without a matching binding are ignored. ';
          if (missing.length) throw Error('CSV headers are missing bindings: ' + missing.map((item) => item.name).join(', '));
          const cases: SuiteCase[] = table.rows.map((row, index) => {
            const values: Record<string, string> = {};
            table.headers.forEach((header, column) => {
              if (entry.bindings.some((binding) => binding.name === header)) values[header] = row.values[column]!;
            });
            const idColumn = table.headers.indexOf('id');
            const rawId = idColumn >= 0 ? row.values[idColumn]! : `row-${index + 1}`;
            const id = /^[A-Za-z0-9_-]{1,40}$/.test(rawId) ? rawId : `row-${index + 1}`;
            return { id, values };
          });
          pendingCases = cases;
          preview.textContent = `${cases.length} CSV row(s), ${table.headers.length} columns. ${warnings}`;
        }
      } catch (e) {
        preview.textContent = 'Import error: ' + (e as Error).message;
      }
    }
    area.oninput = parseInput;
    const append = btn('Append rows and save new revision', async () => {
      append.disabled = true;
      message.textContent = '';
      try {
        if (!pendingCases?.length) throw Error('Paste valid rows with at least one case.');
        const next: SuiteDefinition = structuredClone(suite);
        next.revision = suite.revision + 1;
        const used = new Set(next.entries[0]!.cases.map((item) => item.id));
        for (const row of pendingCases) {
          let id = row.id;
          let suffix = 1;
          while (used.has(id)) id = `${row.id.slice(0, 32)}-${suffix++}`;
          used.add(id);
          next.entries[0]!.cases.push({ ...row, id });
        }
        const validation = await suiteRequest({ action: 'validateSuite', suite: next });
        const diagnostics = (validation.diagnostics as Array<{ severity: string; message: string }> | undefined) ?? [];
        const errors = diagnostics.filter((item) => item.severity === 'error');
        if (errors.length) throw Error(errors.slice(0, 4).map((item) => item.message).join(' '));
        await suiteRequest({ action: 'saveSuite', suite: next });
        panel.close();
        notify(`Saved suite revision ${next.revision} with ${pendingCases.length} imported row(s).`);
        await load();
      } catch (e) {
        warn(message, e);
        append.disabled = false;
      }
    });
    panel.append(area, preview, message, box('actions', btn('Preview', parseInput), append));
    area.focus();
  }

  function compareSuiteReports() {
    openPanel('Compare suite reports', 'Choose two exported JSON reports. This check runs locally with strict defaults and no resource budgets.');
    const baseline = create('input');
    const candidate = create('input');
    const result = box('lab-stack');
    result.setAttribute('role', 'status');
    for (const file of [baseline, candidate]) {
      file.type = 'file';
      file.accept = '.json,application/json';
      file.onchange = () => result.replaceChildren();
    }
    const compare = btn('Check regression', async () => {
      compare.disabled = true;
      result.replaceChildren();
      try {
        const read = async (picker: HTMLInputElement) => {
          const file = picker.files?.[0];
          if (!file || file.size > 32 * 1024 * 1024) throw Error('Select two JSON reports up to 32 MiB each.');
          return parseMachineReport(await file.text());
        };
        const [a, b] = await Promise.all([read(baseline), read(candidate)]);
        const policy = evaluateRegressionPolicy(a, b);
        result.append(create('strong', 'Regression policy · ' + policy.verdict.toUpperCase()),
          create('p', policy.summary), create('p', 'Candidate run · ' + b.verdict));
        for (const item of policy.violations.slice(0, 10)) result.append(create('p', item.caseKey + ' · ' + item.message));
        for (const item of policy.unevaluable.slice(0, 10)) result.append(create('p', item.caseKey + ' · ' + item.reason));
        result.append(btn('Download policy result', () => downloadText('regression.json', JSON.stringify(policy, null, 2), 'application/json')));
      } catch (e) {
        result.textContent = e instanceof Error ? e.message : 'Could not compare the selected reports.';
      } finally { compare.disabled = false; }
    }, 'primary');
    panel.append(field('Baseline JSON', baseline), field('Candidate JSON', candidate), compare, result);
  }

  function exportJobReport(job: SuiteJob) {
    void (async () => {
      try {
        const result = await send('suiteReport', { jobId: job.id });
        openPanel('Export machine report', `Job ${job.id} · ${job.status} · ${statusCounts(job)}`);
        panel.append(
          create('p', 'JSON and JUnit reports contain sanitized evidence references, profile, schema and provenance.'),
          box(
            'actions lab-actions',
            btn('Download JSON report', () => downloadText(`${job.suiteId}-${job.id}.json`, JSON.stringify(result.report, null, 2), 'application/json')),
            btn('Download JUnit XML', () => downloadText(`${job.suiteId}-${job.id}.xml`, String(result.junit ?? ''), 'application/xml')),
            btn('Download text summary', () => downloadText(`${job.suiteId}-${job.id}.txt`, String(result.text ?? ''), 'text/plain')),
          ),
        );
      } catch (e) {
        warn(error, e);
      }
    })();
  }

  function renderJob(job: SuiteJob) {
    const card = box('lab-card suite-job');
    const head = box('lab-inline');
    head.append(create('strong', `Job ${job.id.slice(0, 12)}… · ${job.status.toUpperCase()}`));
    head.append(create('small', `attempt ${job.attempt}${job.parentJobId ? ` · retry of ${job.parentJobId.slice(0, 12)}…` : ''} · ${statusCounts(job)}`));
    card.append(head);
    card.append(create('small', job.source === 'offline' ? 'Offline replay · upstream disabled' :
      job.source === 'capture' ? 'Captured ' + Object.keys(job.fixtures ?? {}).length + ' case(s)' : 'Live testnet reads'));
    if (job.candidate) card.append(create('code', 'Candidate ' + job.candidate.alias + ' · ' + job.candidate.sha256));
    if (job.planDigest) card.append(create('code', 'plan ' + job.planDigest.slice(0, 16) + '…'));
    const rows = box('case-results');
    for (const item of job.cases) {
      const line = box('case-result ' + item.state);
      line.append(
        create('b', item.key),
        create('span', ' · ' + item.state + (item.durationMs !== undefined ? ` (${item.durationMs}ms)` : '')),
      );
      if (item.error) line.append(create('small', ' — ' + item.error));
      if (item.skippedReason && item.state !== 'passed') line.append(create('small', ' — ' + item.skippedReason));
      if (item.checkpointHash) {
        const checkpoint = create('code', 'Checkpoint · ' + item.checkpointHash.slice(0, 12));
        checkpoint.title = item.checkpointHash;
        line.append(checkpoint);
      }
      const pin = job.fixtures?.[item.key];
      if (pin) line.append(btn('Download capture', async () => {
        try {
          const { fixture } = await send('getFixture', { fixtureId: pin.id });
          if (!fixture || record(fixture).contentHash !== pin.hash) throw Error('The pinned capture is unavailable.');
          downloadText(pin.id + '.fixture.json', JSON.stringify(fixture, null, 2), 'application/json');
        } catch (e) {
          warn(error, e);
        }
      }));
      if (item.runId)
        line.append(
          btn('Open report', () => {
            window.dispatchEvent(new Event('suite-open-run'));
            location.hash = '';
            import('./routes').then(({ navigateWorkspace }) => navigateWorkspace('playground', 'run/' + item.runId));
          }),
        );
      rows.append(line);
    }
    card.append(rows);
    const actions = box('actions lab-actions');
    if (['queued', 'running'].includes(job.status)) {
      actions.append(
        btn('Cancel job', async () => {
          try {
            await send('cancelJob', { jobId: job.id });
            watchJob(job.id);
          } catch (e) {
            warn(error, e);
          }
        }),
      );
    } else {
      actions.append(btn('Export report', () => exportJobReport(job)));
      if (job.candidate) actions.append(btn('Review candidate', () => reviewCandidateJob(job)));
      const failed = job.cases.some((item) => ['failed', 'invalid', 'blocked', 'interrupted', 'cancelled'].includes(item.state));
      if (failed)
        actions.append(
          btn('Rerun failures', async () => {
            try {
              const result = await send('retryCases', { jobId: job.id });
              const next = result.job as SuiteJob;
              jobs.unshift(next);
              activeJobId = next.id;
              render();
              watchJob(next.id);
            } catch (e) {
              warn(error, e);
            }
          }),
        );
    }
    card.append(actions);
    return card;
  }

  function render() {
    content.replaceChildren();
    const toolbar = box('actions lab-actions');
    toolbar.append(
      btn('Import suite JSON', openImportSuite),
      btn('Compare suite reports', compareSuiteReports),
      btn('Refresh', () => void load()),
    );
    if (data.scenarios.length) toolbar.prepend(btn('Create from scenario', () => scenarioSuite()));
    if (suites.length) toolbar.prepend(field('Suite data source', source, 'Capture saves each case for offline replay. Offline runs never query testnet.'));
    content.append(toolbar);
    if (offlineStarter) {
      content.append(create('p', 'Five recorded deposit cases cover valid amounts, zero, negative input and insufficient funds. Choose Run all with Offline replay to use only bundled reads.'));
    } else if (!isDemoWorkspace()) {
      const starter = btn('Open offline example', async () => {
        starter.disabled = true;
        try {
          await openOfflineStarter();
        } catch (e) {
          warn(error, e);
          starter.disabled = false;
        }
      });
      content.append(box('lab-card', create('strong', 'Try five deposit checks'),
        create('p', 'Open a separate project with a contract, a suite and its recorded inputs. Running it needs the private worker and Docker. No testnet connection is required.'), starter));
    }
    if (reviewBuild) content.append(create('p', 'Choose Test a build on the suite you want to run with ' + reviewBuild.slice(0, 12) + '…'));
    if (!suites.length) {
      content.append(
        box(
          'lab-card',
          create('strong', 'No test suites yet'),
          create('p', 'Save a scenario in Playground, then choose Use in test suite in its editor to pin that revision. You can also import a suite JSON with input bindings and multiple cases.'),
          box('actions lab-actions', btn('Open Playground', () => navigateWorkspace('playground'))),
        ),
      );
      return;
    }
    for (const item of suites) {
      const { suite } = item;
      const selected = suite.id === selectedSuiteId;
      const card = box('lab-card suite-card' + (selected ? ' selected' : ''));
      const head = box('lab-inline');
      head.append(create('strong', suite.name));
      head.append(create('small', `${suite.id}@${suite.revision} · ${suite.entries.length} entry(ies) · ${suite.entries.reduce((n, entry) => n + entry.cases.length, 0)} case(s) · isolation ${suite.policy.isolation} · ${suite.policy.failFast ? 'fail-fast' : 'continue after failures'}`));
      card.append(head);
      if (suite.description) card.append(create('p', suite.description));
      const latest = latestJobFor(suite.id, suite.revision);
      if (latest) card.append(create('p', `Latest job: ${latest.status.toUpperCase()} · ${statusCounts(latest)}`));
      const suiteActions = box('actions lab-actions');
      if (!selected)
        suiteActions.append(
          btn('Select suite', () => {
            selectedSuiteId = suite.id;
            selectedCases.clear();
            render();
          }),
        );
      suiteActions.append(
        btn('Run all', () => startSuiteRun(suite)),
        ...(selected ? [btn('Run selected', () => startSuiteRun(suite, [...selectedCases]))] : []),
        btn('Test a build', () => void reviewCandidate(suite)),
        btn('Case isolation', () => editIsolation(suite)),
        btn('Add boundary rows', () => addBoundaryPreview(suite)),
        btn('Import CSV/JSON rows', () => importRowsDialog(suite)),
        btn('Export suite', () => downloadText(`${suite.id}-r${suite.revision}.json`, JSON.stringify(suite, null, 2), 'application/json')),
        btn('Validate', async () => {
          try {
            const result = await suiteRequest({ action: 'validateSuite', suite });
            const diagnostics = (result.diagnostics as Array<{ severity: string; code: string; message: string }> | undefined) ?? [];
            openPanel('Suite validation', `${suite.id}@${suite.revision} · ${diagnostics.length} diagnostic(s)`);
            if (!diagnostics.length) panel.append(create('p', 'No validation issues found. Ready to run.'));
            for (const diag of diagnostics.slice(0, 50)) panel.append(create('code', `${diag.severity} ${diag.code}: ${diag.message}`));
          } catch (e) {
            warn(error, e);
          }
        }),
      );
      card.append(suiteActions);
      if (selected) {
        const table = create('table');
        table.className = 'suite-table';
        const thead = create('thead');
        const headRow = create('tr');
        for (const label of ['', 'Entry', 'Case', 'Values', 'Expectations', 'Latest result']) headRow.append(create('th', label));
        thead.append(headRow);
        const tbody = create('tbody');
        const latestByKey = new Map((latest?.cases ?? []).map((row) => [row.key, row]));
        for (const entry of suite.entries) {
          for (const row of entry.cases) {
            const key = suiteKey(entry.id, row.id);
            const tr = create('tr');
            const selectCell = create('td');
            const checkbox = create('input');
            checkbox.type = 'checkbox';
            checkbox.checked = selectedCases.has(key);
            checkbox.setAttribute('aria-label', 'Select case ' + key);
            checkbox.onchange = () => {
              if (checkbox.checked) selectedCases.add(key);
              else selectedCases.delete(key);
            };
            selectCell.append(checkbox);
            const result = latestByKey.get(key);
            tr.append(
              selectCell,
              create('td', entry.id),
              create('td', row.id),
              create('td', JSON.stringify(row.values)),
              create('td', (row.expect ?? []).map((exp) => `${exp.stepId}:${exp.outcome}${exp.code !== undefined ? '#' + exp.code : ''}${exp.equals ? `=${String(exp.equals.value)}` : ''}`).join(', ') || '—'),
              create('td', result ? `${result.state}${result.error ? ' · ' + result.error : ''}` : '—'),
            );
            tbody.append(tr);
          }
        }
        table.append(thead, tbody);
        const wrapper = box('table-scroll');
        wrapper.append(table);
        card.append(wrapper);
        const expandInfo = expandSuite(suite);
        card.append(create('p', `Run all starts ${expandInfo.length} isolated case(s). ` +
          (suite.policy.isolation === 'checkpoint' ? 'Each entry shares a deployment checkpoint. Uncached reads use live testnet.' :
            'Each case deploys to a fresh private worker.')));
      }
      content.append(card);
    }
    const history = box('lab-stack');
    history.append(create('h2', 'Suite job history'));
    const visibleJobs = jobs.slice(0, 12);
    if (!visibleJobs.length) history.append(create('p', 'No suite jobs yet.'));
    for (const job of visibleJobs) history.append(renderJob(job));
    content.append(history);
    if (activeJobId && jobs.some((job) => job.id === activeJobId)) {
      const active = jobs.find((job) => job.id === activeJobId)!;
      status.textContent = `Suite job ${active.status}: ${active.counts.passed}/${active.totalCases} passed · ${statusCounts(active)}`;
    }
  }

  render();
  void load();
  return root;
}
