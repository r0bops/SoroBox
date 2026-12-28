import './inspector-trace.css';
import { send, data, box, btn, alertBox, warn, field, input, select } from './lab-controls';
import { projectFetch, projectId } from './storage';
import { create, openPanel, panel, notify } from './ui';
import { buildInspector, compareReports, type InspectorView, type ReportComparison } from '../src/core/inspector';
import { navigateWorkspace } from './routes';
import type { LabRun } from '../src/core/lab-types';

function record(value: unknown): Record<string, unknown> {
  return (value ?? {}) as Record<string, unknown>;
}

function download(name: string, text: string, type: string) {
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

function runChoices(): Array<[string, string]> {
  const map = new Map<string, string>();
  for (const summary of data.history ?? [])
    map.set(summary.id, `${summary.name} · ${summary.state} · ${new Date(summary.started).toLocaleString()}`);
  for (const live of data.live ?? [])
    map.set(live.id, `${live.name} · ${live.state}${live.busy ? ' · running' : ''} · live`);
  for (const archive of data.archives ?? [])
    map.set(
      `archive:${archive.index}`,
      `${archive.name} · imported report · ${archive.state} · ${new Date(archive.started).toLocaleString()}`,
    );
  return [...map.entries()];
}

async function fetchRun(id: string): Promise<LabRun> {
  if (id.startsWith('archive:')) {
    const index = id.slice('archive:'.length);
    if (!/^\d+$/.test(index)) throw Error('Invalid archived report reference.');
    const response = await projectFetch('/api/playground/projects/reports/' + index);
    const body = (await response.json()) as { report?: LabRun; error?: { message?: string } };
    if (!response.ok || !body.report) throw Error(body.error?.message ?? 'Archived report unavailable.');
    return body.report;
  }
  const response = await projectFetch('/api/playground/lab/' + encodeURIComponent(id));
  const body = (await response.json()) as { run?: LabRun; error?: { message?: string } };
  if (!response.ok || !body.run) throw Error(body.error?.message ?? 'Report unavailable.');
  return body.run;
}

async function bundleRequest(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!data.csrf) await send('listBundles', {});
  const response = await projectFetch('/api/playground/bundles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SoroBox-Session': data.csrf! },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let result: Record<string, unknown>;
  try {
    result = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw Error('Bundle endpoint returned an unreadable response.');
  }
  if (!response.ok) {
    const error = record(result.error);
    throw Error(String(error.message ?? 'Bundle request failed.') + (error.recovery ? ' ' + String(error.recovery) : ''));
  }
  return result;
}

function shareFailurePanel(run: LabRun, onDone: () => void) {
  openPanel(
    'Share failure',
    'Create a redacted debugging bundle for a teammate. Credentials, tokens, private paths, worker identities, trust grants and raw databases are excluded. Nothing runs on import.',
  );
  const name = input(`${run.name} · selected failure`.slice(0, 80));
  const mode = select([
    ['replayable', 'replayable (pinned offline capture, no upstream reads)'],
    ['derived', 'derived (fresh private replay or signer rebind)'],
    ['evidence-only', 'evidence-only (cannot execute)'],
  ]);
  if (!run.origin?.fixtureHash) mode.value = run.scenario ? 'derived' : 'evidence-only';
  const includeDeps = create('input');
  includeDeps.type = 'checkbox';
  includeDeps.checked = true;
  const includeLabel = create('label');
  includeLabel.append(includeDeps, ' Include pinned artifact dependencies');
  const message = alertBox();
  const previewBox = box('lab-stack');
  let encoded = '';
  const generate = btn('Preview bundle', async () => {
    generate.disabled = true;
    message.textContent = '';
    previewBox.replaceChildren();
    try {
      const result = await bundleRequest({
        action: 'exportBundle',
        runId: run.id,
        name: name.value.trim() || 'Selected failure',
        mode: mode.value,
        includeDependencies: includeDeps.checked,
      });
      encoded = String(result.encoded ?? '');
      const preview = record(result.bundlePreview);
      const warnings = (preview.warnings as string[] | undefined) ?? [];
      previewBox.append(
        create('strong', `Preview · ${String(preview.mode)} · ${String(preview.sizeBytes)} bytes · ${String(preview.recordCount)} record(s)`),
        create('p', `Replayable: ${preview.replayable ? 'yes' : 'no'} · signer rebind required: ${preview.requiresSignerRebind ? 'yes' : 'no'} · executes on import: no`),
        create('p', `Expected failure: ${preview.expectedFailure ? JSON.stringify(preview.expectedFailure) : 'none recorded'}`),
        create('p', `Artifacts: ${((preview.artifacts as Array<{ fileName: string; sha256: string }> | undefined) ?? []).map((a) => `${a.fileName} (${a.sha256.slice(0, 12)}…)`).join(', ') || 'none'}`),
        create('p', `Actor requirements: ${((preview.actorRequirements as Array<{ name: string; rebindRequired?: boolean }> | undefined) ?? []).map((a) => `${a.name}${a.rebindRequired ? ' (rebind)' : ''}`).join(', ') || 'none'}`),
        create('p', `Omissions: ${((preview.omissions as string[] | undefined) ?? []).join(' ')}`),
        create('p', `Redactions: ${((preview.redactions as Array<{ field: string }> | undefined) ?? []).map((r) => r.field).join(', ') || 'none'}`),
        create('p', `Exported fields: ${((preview.records as Array<{ id: string; fields: string[] }> | undefined) ?? []).map((r) => `${r.id}[${r.fields.join(',')}]`).join(' · ')}`),
      );
      for (const warning of warnings) previewBox.append(create('p', 'Warning: ' + warning));
      const downloadButton = btn('Download bundle JSON', () => {
        download(`${String(record(result.bundle).manifest ? record(record(result.bundle).manifest).id : 'debug')}.json`, encoded, 'application/json');
        onDone();
      });
      const importNow = btn('Import as a copy in this project', async () => {
        try {
          const imported = await bundleRequest({ action: 'importBundle', bundle: JSON.parse(encoded) });
          notify(imported.duplicate ? 'Bundle already imported in this project.' : 'Debug bundle imported as a copy; nothing was executed.');
          panel.close();
          onDone();
        } catch (e) {
          warn(message, e);
        }
      });
      previewBox.append(box('actions lab-actions', downloadButton, importNow));
    } catch (e) {
      warn(message, e);
      generate.disabled = false;
    }
  });
  panel.append(
    field('Bundle name', name),
    field('Replay mode', mode, run.origin?.fixtureHash ? 'This report includes a pinned capture.' :
      'For offline replay, capture and save this run first. Derived copies can be reviewed and run separately.'),
    includeLabel,
    box('actions lab-actions', generate),
    message,
    previewBox,
  );
}

function renderInspector(container: HTMLElement, view: InspectorView, runId: string, reload: (stepId?: string) => void, share?: LabRun, refreshBundles?: () => void) {
  container.replaceChildren();
  const run = view.run;
  const header = box('lab-card');
  header.append(
    create('strong', `${run.name} · ${run.state}`),
    create(
      'p',
      `Mode ${run.mode ?? 'live'} · backend ${run.backend ?? 'unknown'} · Protocol ${run.protocol ?? '?'} · authorization ${run.authorizationMode ?? 'unknown'} · ledger ${run.ledger ?? 'n/a'} · clock ${run.clock ? `${run.clock.sequence} @ ${run.clock.timestamp}` : 'n/a'}`,
    ),
    create('p', `Source: ${run.source?.source ?? 'private worker'}${run.source?.network ? ` · ${run.source.network}` : ''}${run.source?.ledger !== undefined && run.source?.ledger !== null ? ` · ledger ${run.source.ledger}` : ''}${run.source?.capturedAt ? ` · captured ${run.source.capturedAt}` : ''}`),
    create('p', `Evidence completeness: ${run.evidenceCompleteness.level}${run.evidenceCompleteness.missing.length ? ` · missing: ${run.evidenceCompleteness.missing.join(', ')}` : ''}`),
  );
  for (const notice of view.notices) header.append(create('p', 'Note: ' + notice));
  container.append(header);

  const columns = box('inspector-columns');
  const timeline = box('lab-card inspector-timeline');
  timeline.append(create('strong', 'Execution timeline'));
  for (const item of view.timeline) {
    const line = btn(
      '',
      () => reload(item.stepId),
      'timeline-item' + (item.index === view.selectedIndex ? ' selected' : '') + (item.isFirstFailure ? ' first-failure' : ''),
    );
    line.replaceChildren(
      create('b', `${item.index + 1}. ${item.stepId} · ${item.kind} ${item.fn}`),
      create('small', ` · ${item.status} · execution ${item.execution} · assertion ${item.assertion} · layer ${item.failureLayer}${item.durationMs ? ` · ${item.durationMs}ms` : ''}${item.isFirstFailure ? ' · FIRST FAILURE' : ''}`),
    );
    timeline.append(line);
  }
  const detailHost = box('lab-card inspector-detail');
  columns.append(timeline, detailHost);
  container.append(columns);
  const detail = view.selected;
  if (!detail) {
    detailHost.append(create('p', 'No steps recorded.'));
    return;
  }
  const step = record(detail.step);
  detailHost.append(
    create('strong', `${String(step.fn)} · alias ${String(step.deployment ?? 'n/a')} · digest ${String(record(step).artifactSha256 ?? '').slice(0, 12) || 'unknown'}`),
    create('p', `Caller ${String(step.actor)} · kind ${String(step.kind)}${step.expectedCode ? ` · expected code ${String(step.expectedCode)}` : ''}`),
    create('p', `Simulation/application: ${String(step.kind)} · ${detail.error ? `error: ${detail.error}` : detail.result ? 'returned a value' : 'no result'}`),
    create('p', `Inputs: ${JSON.stringify(detail.args ?? step.args)}`),
    create('p', `Result: ${JSON.stringify(detail.result ?? null)}`),
    create('p', `Expected: ${JSON.stringify(detail.expected ?? null)}`),
    create('p', `Provenance: ${JSON.stringify(detail.provenance)}`),
    create('p', 'Recovery: ' + detail.recovery),
  );
  const frames = box('simulation-trace');
  if (view.frames.available) {
    frames.append(create('strong', `Observed call frames (${view.frames.items.length})`),
      create('small', 'Host diagnostics from this simulation, in call order'));
    const list = create('ol');
    for (const frame of view.frames.items) {
      const line = create('li');
      line.style.paddingInlineStart = Math.min(frame.depth, 6) + 'em';
      const label = create('code', frame.label);
      label.title = frame.parentId ? `Depth ${frame.depth} · called by ${frame.parentId}` : 'Top-level call';
      line.append(label);
      list.append(line);
    }
    frames.append(list);
  } else {
    frames.append(create('strong', 'Nested call frames unavailable'),
      create('small', view.frames.reason ?? 'No complete host trace for this step.'));
    if (detail.tabs.events.length) {
      const fallback = create('details');
      const events = create('ol');
      for (const event of detail.tabs.events) {
        const line = create('li');
        line.append(create('code', event.decoded));
        events.append(line);
      }
      fallback.append(create('summary', `Ordered events (${detail.tabs.events.length})`), events);
      frames.append(fallback);
    }
  }
  detailHost.append(frames);
  const contextButton = btn('Open matching scenario step copy', () => {
    if (detail.contextLink?.runId) {
      const scenario = data.scenarios.find((item) => item.id === share?.scenario?.id) ?? data.scenarios[0];
      if (scenario) navigateWorkspace('playground', 'edit/' + scenario.id);
      else notify('No saved scenario copy exists for this report; use Branch in Snapshots or import the scenario file.');
    }
  });
  const tabs: Array<[string, () => Node]> = [
    [
      'Events',
      () => {
        const host = box();
        if (!detail.tabs.events.length) host.append(create('p', 'No decoded events were recorded in this evidence.'));
        for (const event of detail.tabs.events)
          host.append(create('code', `${event.label}${event.malformed ? ' (malformed)' : ''}${event.truncated ? ' (truncated)' : ''}: ${event.decoded}${event.raw ? ` · raw ${event.raw}` : ''}`));
        return host;
      },
    ],
    [
      'Logs',
      () => {
        const host = box();
        const logs = detail.tabs.logs;
        if (!logs.length) host.append(create('p', 'No logs recorded.'));
        for (const line of logs) host.append(create('code', line));
        return host;
      },
    ],
    [
      'Authorizations',
      () => {
        const host = box();
        if (!detail.tabs.authorizations.length) host.append(create('p', 'No authorization tab entries recorded.'));
        for (const auth of detail.tabs.authorizations) {
          host.append(create('p', `Entries: ${auth.count === null ? 'unknown' : auth.count} · ${auth.note}`));
          for (const entry of auth.entries.slice(0, 20)) host.append(create('code', entry));
        }
        return host;
      },
    ],
    [
      'Resources',
      () => {
        const r = detail.tabs.resources;
        return box(
          'lab-card',
          create('p', `Fee: ${r.fee ?? 'unknown'} stroops · CPU ${r.cpuInsns ?? 'unknown'} instructions · memory ${r.memBytes ?? 'unknown'} bytes · read ${r.readBytes ?? 'unknown'} · write ${r.writeBytes ?? 'unknown'} · instructions ${r.instructions ?? 'unknown'}`),
          create('p', r.estimates ? 'Simulation estimates — not measured network fees.' : 'Measured values as recorded.'),
          create('p', 'Footprint: ' + detail.tabs.footprint.note),
        );
      },
    ],
    [
      'Storage',
      () => {
        const s = detail.tabs.storage;
        const host = box(
          'lab-card',
          create('p', `Storage status: ${s.status} · ${s.note}`),
        );
        for (const change of s.changes) host.append(create('code', `${change.key}: before ${change.before} → after ${change.after}`));
        return host;
      },
    ],
    [
      'TTL',
      () => {
        const host = box();
        if (!detail.tabs.ttl.length) host.append(create('p', 'No TTL evidence recorded. Displaying TTL metadata does not prove expiry enforcement.'));
        for (const item of detail.tabs.ttl) host.append(create('code', `${item.key} · liveUntilLedgerSeq ${item.liveUntilLedgerSeq ?? 'unknown'}`));
        return host;
      },
    ],
    [
      'Raw XDR / decoded',
      () => {
        const host = box();
        for (const raw of detail.tabs.raw) host.append(create('code', `${raw.label}${raw.malformed ? ' (malformed)' : ''}: ${raw.decoded}${raw.raw ? ` · raw ${raw.raw}` : ''}`));
        if (!detail.tabs.raw.length) host.append(create('p', 'No raw records recorded.'));
        return host;
      },
    ],
  ];
  const tabHost = box('inspector-tabs');
  const tabButtons = box('actions lab-actions');
  const tabContent = box();
  const activate = (label: string, build: () => Node) => {
    for (const button of tabButtons.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.textContent === label));
    tabContent.replaceChildren(build());
  };
  for (const [label, build] of tabs) {
    const button = btn(label, () => activate(label, build));
    button.setAttribute('aria-pressed', 'false');
    tabButtons.append(button);
  }
  tabHost.append(tabButtons, tabContent);
  detailHost.append(tabHost);
  const actions = box('actions lab-actions');
  actions.append(
    contextButton,
    btn('Export sanitized JSON', () => download(`inspector-${runId}.json`, JSON.stringify(view, null, 2), 'application/json')),
  );
  if (share) actions.append(btn('Share failure', () => shareFailurePanel(share, () => { notify('Debug bundle ready.'); refreshBundles?.(); })));
  detailHost.append(actions);
  activate(tabs[0]![0], tabs[0]![1]);
}

export function inspectorView(initialRun?: string) {
  const root = box('lab inspector-view');
  const error = alertBox();
  const content = box('lab-stack');
  root.append(error, content);
  let selectedRunId = initialRun ?? '';
  let request = 0;
  let current: { view: InspectorView; run: LabRun } | undefined;
  const bundlesHost = box('lab-stack');
  const replayResults = new Map<string, HTMLElement>();
  let bundleLoad = 0;

  async function loadRun(id: string, selectedStepId?: string) {
    error.textContent = '';
    try {
      const ticket = ++request;
      const run = id === 'imported-file' && current ? current.run : await fetchRun(id);
      if (ticket !== request || !root.isConnected) return;
      if (id.startsWith('archive:') || id === 'imported-file') {
        // Archived/imported reports are immutable evidence outside the worker
        // database; build the same inspector view locally without rewriting.
        current = { view: buildInspector(run, selectedStepId), run };
      } else {
        const result = await send('inspectRun', {
          id,
          ...(selectedStepId ? { selectedStepId } : {}),
        });
        if (ticket !== request || !root.isConnected) return;
        current = { view: result.inspector as InspectorView, run };
      }
      selectedRunId = id;
      render();
    } catch (e) {
      warn(error, e);
    }
  }

  function openReportFile() {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = '.json,application/json';
    picker.hidden = true;
    document.body.append(picker);
    picker.onchange = async () => {
      const file = picker.files?.[0];
      picker.remove();
      if (!file) return;
      try {
        if (file.size > 32 * 1024 * 1024) throw Error('Report files are limited to 32 MiB.');
        const raw = JSON.parse(await file.text()) as Record<string, unknown>;
        const run = (raw.run ?? raw.report ?? raw) as unknown as LabRun;
        if (!run || typeof run !== 'object' || !Array.isArray(run.entries) || !run.setup?.environment)
          throw Error('Choose a SoroBox run report with entries and setup.');
        current = { view: buildInspector(run), run };
        request++;
        selectedRunId = 'imported-file';
        render();
      } catch (e) {
        warn(error, e);
      }
    };
    picker.click();
  }

  async function importBundleFile() {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = '.json,application/json';
    picker.hidden = true;
    document.body.append(picker);
    picker.onchange = async () => {
      const file = picker.files?.[0];
      picker.remove();
      if (!file) return;
      try {
        if (file.size > 32 * 1024 * 1024) throw Error('Debug bundles are limited to 32 MiB.');
        const bundle = JSON.parse(await file.text());
        const result = await bundleRequest({ action: 'previewBundle', bundle });
        const preview = record(result.bundlePreview);
        openPanel('Import debugging bundle', 'Preview only — importing creates a copy and never executes anything.');
        panel.append(
          create('p', `Bundle ${String(preview.id)} · mode ${String(preview.mode)} · ${String(preview.sizeBytes)} bytes · records ${String(preview.recordCount)}`),
          create('p', `Replayable: ${preview.replayable ? 'yes' : 'no'} · signer rebind required: ${preview.requiresSignerRebind ? 'yes' : 'no'} · compatibility: ${record(preview.compatibility).supported ? 'supported' : 'unsupported — ' + String(record(preview.compatibility).reasons)}`),
          create('p', 'Executes on import: no — importing creates a new project copy and never runs a worker.'),
          create('p', 'Artifacts: ' + (((preview.artifacts as Array<{ fileName: string }> | undefined) ?? []).map((a) => a.fileName).join(', ') || 'none')),
          create('p', 'Omissions: ' + (((preview.omissions as string[] | undefined) ?? []).join(' ') || 'none')),
          create('p', 'Redactions: ' + (((preview.redactions as Array<{ field: string }> | undefined) ?? []).map((r) => r.field).join(', ') || 'none')),
        );
        for (const warning of (preview.warnings as string[] | undefined) ?? []) panel.append(create('p', 'Warning: ' + warning));
        const message = alertBox();
        const confirmImport = btn('Import as a copy', async () => {
          confirmImport.disabled = true;
          try {
            const imported = await bundleRequest({ action: 'importBundle', bundle });
            panel.close();
            notify(imported.duplicate ? 'Bundle already exists in this project.' : 'Bundle imported as a copy. Nothing was executed.');
            await loadBundles();
          } catch (e) {
            warn(message, e);
            confirmImport.disabled = false;
          }
        });
        panel.append(create('pre', JSON.stringify(preview, null, 2)), message, box('actions', btn('Cancel', () => panel.close()), confirmImport));
      } catch (e) {
        warn(error, e);
      }
    };
    picker.click();
  }

  async function loadBundles() {
    try {
      const requestId = ++bundleLoad;
      const response = await projectFetch('/api/playground/bundles');
      if (!response.ok) {
        bundlesHost.replaceChildren();
        return;
      }
      const body = (await response.json()) as { bundles?: Array<{ id: string; mode: string; contentHash: string; body?: { bundle?: { manifest?: { name?: string; backendRequirements?: { signed?: boolean } } }; imported?: Record<string, unknown> } }> };
      if (requestId !== bundleLoad) return;
      const bundles = body.bundles ?? [];
      bundlesHost.replaceChildren(create('h2', 'Imported debugging bundles'));
      if (!bundles.length) {
        bundlesHost.append(create('p', 'No debugging bundles imported in this project.'));
        return;
      }
      for (const stored of bundles) {
        const name = stored.body?.bundle?.manifest?.name ?? stored.id;
        const card = box('lab-card bundle-card');
        card.append(
          create('strong', `${name} · ${stored.mode}`),
          create('small', ` · ${stored.id} · ${stored.contentHash.slice(0, 16)}…`),
          create('p', 'Imported as a copy. Replay validates recorded failure layers, step IDs, error codes and selected state predicates; upstream reads stay denied for offline captures.'),
        );
        const resultHost = replayResults.get(stored.id) ?? box('lab-note');
        replayResults.set(stored.id, resultHost);
        resultHost.setAttribute('role', 'status');
        const signed = !!stored.body?.bundle?.manifest?.backendRequirements?.signed;
        const replay = btn(signed ? 'Rebind test signers and replay offline' : 'Replay offline', async () => {
          if (resultHost.getAttribute('aria-busy') === 'true') return;
          resultHost.setAttribute('aria-busy', 'true');
          replay.disabled = true;
          resultHost.textContent = 'Replaying from pinned inputs…';
          try {
            const result = await bundleRequest({ action: 'replayBundle', bundleId: stored.id, rebindSigners: signed });
            const replayInfo = record(result.replay);
            const run = record(result.run);
            resultHost.replaceChildren(
              create('strong', `Replay ${replayInfo.matchedExpected ? 'matched the recorded result' : 'diverged from the recorded result'} · ${String(replayInfo.replayMode)} · upstream attempts ${String(replayInfo.upstreamAttempts ?? 'unknown')}`),
              create('p', `${replayInfo.derived ? 'Derived replay (signer rebind or material redaction).' : 'Direct replay.'} ${replayInfo.upstreamDeniedOffline ? 'Upstream reads denied offline.' : ''}`),
              create('p', `Checks: ${((replayInfo.checks as Array<{ check: string; matched: boolean }> | undefined) ?? []).map((c) => `${c.check}:${c.matched ? 'OK' : 'DIFF'}`).join(' · ')}`),
            );
            if (replayInfo.firstDivergence)
              resultHost.append(create('pre', 'First divergence: ' + JSON.stringify(replayInfo.firstDivergence, null, 2)));
            if (replayInfo.reportComparison) {
              const comparison = replayInfo.reportComparison as ReportComparison;
              resultHost.append(create('p', 'Compared to original: ' + comparison.verdict.summary));
            }
            resultHost.append(
              box(
                'actions lab-actions',
                btn('Open replay report', () => navigateWorkspace('playground', 'run/' + String(run.id))),
              ),
            );
          } catch (e) {
            resultHost.textContent = e instanceof Error ? e.message : 'Replay failed.';
          } finally {
            resultHost.removeAttribute('aria-busy');
            replay.disabled = false;
          }
        });
        const branch = btn('Branch with changes', () => {
          openPanel('Branch with changes', 'Create a derived scenario copy with one changed input. The original evidence stays immutable.');
          const stepId = input('');
          stepId.placeholder = 'Step ID (e.g. deposit)';
          stepId.setAttribute('aria-label', 'Step ID');
          const argIndex = input('0');
          argIndex.setAttribute('aria-label', 'Argument index');
          const type = input('i128');
          type.setAttribute('aria-label', 'Typed value type');
          const value = input('');
          value.setAttribute('aria-label', 'Typed value');
          const name = input('Derived branch');
          name.setAttribute('aria-label', 'Branch scenario name');
          const message = alertBox();
          const createBranch = btn('Create branch copy', async () => {
            createBranch.disabled = true;
            try {
              const result = await bundleRequest({
                action: 'branchBundle',
                bundleId: stored.id,
                name: name.value.trim() || 'Derived branch',
                stepEdits: stepId.value.trim()
                  ? [{ stepId: stepId.value.trim(), argIndex: Number(argIndex.value), value: { type: type.value.trim(), value: value.value } }]
                  : [],
              });
              const scenario = record(result.scenario);
              panel.close();
              notify('Derived scenario copy saved. Review and run it explicitly; original evidence was not changed.');
              navigateWorkspace('playground', 'edit/' + String(scenario.id));
            } catch (e) {
              warn(message, e);
              createBranch.disabled = false;
            }
          });
          panel.append(
            field('Step ID', stepId, 'Leave empty to branch without input changes'),
            field('Argument index', argIndex),
            field('Typed value type', type),
            field('Typed value', value),
            field('Branch name', name),
            message,
            box('actions', btn('Cancel', () => panel.close()), createBranch),
          );
        });
        const actions = box('actions lab-actions');
        if (stored.mode === 'evidence-only') resultHost.textContent = 'Evidence only. This bundle cannot execute.';
        else {
          if (stored.body?.imported?.fixtureId) actions.append(replay);
          else resultHost.textContent = 'No offline capture. Branch the scenario to review and start a fresh run with live reads.';
          if (stored.body?.imported?.scenarioId) actions.append(branch);
        }
        card.append(actions, resultHost);
        bundlesHost.append(card);
      }
    } catch {
      /* bundles list is optional until server responds */
    }
  }

  function render() {
    const choices = runChoices();
    content.replaceChildren();
    const toolbar = box('actions lab-actions');
    if (current && !choices.some(([id]) => id === selectedRunId))
      choices.unshift([selectedRunId, current.run.name + ' · ' + selectedRunId]);
    const picker = select([['', 'Choose a run report…'], ...choices], selectedRunId);
    picker.setAttribute('aria-label', 'Run report');
    toolbar.append(
      field('Run report', picker),
      btn('Inspect', () => {
        if (picker.value && picker.value !== selectedRunId && picker.value !== 'imported-file')
          navigateWorkspace('inspector', runPath(picker.value));
        else if (picker.value) void loadRun(picker.value);
      }),
      btn('Open report file', openReportFile),
      btn('Import debugging bundle', importBundleFile),
      btn('Refresh runs', async () => {
        try {
          await send('listBundles', {});
          render();
          await loadBundles();
        } catch (e) {
          warn(error, e);
        }
      }),
    );
    content.append(toolbar);
    if (!current) {
      content.append(
        box(
          'lab-card',
          create('strong', 'Structured execution inspector'),
          create('p', 'Choose a private run report or open a saved/legacy JSON report. The inspector selects the first failure by default, labels unavailable nested frames honestly, and keeps decoded evidence, storage, resources, TTL and raw views separate.'),
        ),
      );
    } else {
      const host = box('lab-stack');
      content.append(host);
      const canShare = !selectedRunId.startsWith('archive:') && selectedRunId !== 'imported-file';
      renderInspector(
        host,
        current.view,
        selectedRunId,
        (stepId) => void loadRun(selectedRunId, stepId),
        canShare ? current.run : undefined,
        () => void loadBundles(),
      );
      if (selectedRunId !== 'imported-file')
        toolbar.append(btn('Open in Comparisons', () => navigateWorkspace('comparisons', runPath(selectedRunId))));
      if (!canShare)
        host.append(
          box(
            'lab-note',
            create(
              'p',
              'This report is archived or imported evidence outside the project store. Share requires a live project run; export sanitized JSON above for read-only handoff.',
            ),
          ),
        );
    }
    content.append(bundlesHost);
    void loadBundles();
  }

  render();
  if (initialRun) void loadRun(initialRun);
  else void send('listBundles', {}).then(() => {
    if (!root.isConnected || current || request) return;
    const first = runChoices()[0];
    if (first) void loadRun(first[0]);
  }).catch((e) => warn(error, e));
  return root;
}

function runPath(id: string) {
  return id.startsWith('archive:') ? 'archive/' + id.slice(8) : 'run/' + id;
}

export function comparisonsView(initialRun?: string) {
  const root = box('lab comparisons-view');
  const error = alertBox();
  const content = box('lab-stack');
  root.append(error, content);
  let comparison: ReportComparison | undefined;
  let baselineRun: LabRun | undefined;
  let branchRun: LabRun | undefined;
  let selectedBaseline = '';
  let selectedCandidate = initialRun ?? '';
  let requestedRun: LabRun | undefined;
  let showChangesOnly = false;
  let focusIndex = 0;

  function render() {
    content.replaceChildren();
    const choices = runChoices();
    if (requestedRun && initialRun && !choices.some(([id]) => id === initialRun))
      choices.unshift([initialRun, requestedRun.name + ' · ' + initialRun]);
    const baseSelect = select([['', 'Choose baseline report…'], ...choices]);
    const branchSelect = select([['', 'Choose candidate report…'], ...choices]);
    baseSelect.setAttribute('aria-label', 'Baseline report');
    branchSelect.setAttribute('aria-label', 'Candidate report');
    branchSelect.value = selectedCandidate || choices[0]?.[0] || '';
    baseSelect.value = selectedBaseline || choices.filter(([id]) => id !== branchSelect.value).at(-1)?.[0] || '';
    const toolbar = box('actions lab-actions');
    toolbar.append(
      field('Baseline', baseSelect),
      field('Candidate', branchSelect),
      btn('Compare reports', async () => {
        error.textContent = '';
        if (!baseSelect.value || !branchSelect.value) {
          error.textContent = 'Choose two private run reports to compare.';
          return;
        }
        try {
          const [a, b] = await Promise.all([fetchRun(baseSelect.value), fetchRun(branchSelect.value)]);
          selectedBaseline = baseSelect.value;
          selectedCandidate = branchSelect.value;
          baselineRun = a;
          branchRun = b;
          comparison = compareReports(a, b);
          focusIndex = 0;
          render();
        } catch (e) {
          warn(error, e);
        }
      }),
    );
    toolbar.append(btn('Inspect candidate', () => {
      if (branchSelect.value) navigateWorkspace('inspector', runPath(branchSelect.value));
      else error.textContent = 'Choose a candidate report first.';
    }));
    content.append(toolbar);
    if (!comparison) {
      content.append(
        box(
          'lab-card',
          create('strong', 'Compare reports, branches and versions'),
          create('p', 'Reports are aligned by stable step ID and occurrence. Inputs, signers, time, dependencies and backend differences are shown before output differences. Missing evidence never implies equality, and a zero baseline has no percentage.'),
        ),
      );
      return;
    }
    const summary = box('lab-card');
    summary.append(
      create('strong', comparison.verdict.matched ? 'Outputs matched' : 'Differences found'),
      create('p', comparison.verdict.summary),
      create('p', `Controlled comparison: ${comparison.comparability.controlled ? 'yes' : 'no'}`),
    );
    if (comparison.comparability.issues.length) {
      summary.append(create('h3', 'Input, signer, time, dependency and backend differences before outputs'));
      const list = create('ul');
      for (const issue of comparison.comparability.issues)
        list.append(create('li', `[${issue.code}] ${issue.field}: ${issue.message}`));
      summary.append(list);
    }
    for (const note of comparison.comparability.notes) summary.append(create('small', 'Note: ' + note));
    if (comparison.verdict.evidenceGaps.length) summary.append(create('p', 'Evidence gaps: ' + comparison.verdict.evidenceGaps.join('; ')));

    const changes = comparison.aligned.filter((item) => item.status !== 'identical');
    const focus = showChangesOnly ? changes : comparison.aligned;
    const target = focus[Math.min(focusIndex, Math.max(0, focus.length - 1))];
    const toggleLabel = create('label');
    const toggle = create('input');
    toggle.type = 'checkbox';
    toggle.checked = showChangesOnly;
    toggle.onchange = () => {
      showChangesOnly = toggle.checked;
      focusIndex = 0;
      render();
    };
    toggleLabel.append(toggle, ' Show changes only');
    const actions = box('actions lab-actions');
    actions.append(
      toggleLabel,
      btn('First divergence', () => {
        focusIndex = 0;
        render();
      }),
      btn('Next failure', () => {
        focusIndex = Math.min(focusIndex + 1, Math.max(0, focus.length - 1));
        render();
      }),
      btn('Export comparison', () => download(`comparison-${baselineRun?.id ?? 'a'}-${branchRun?.id ?? 'b'}.json`, JSON.stringify({ comparison, baselineRun, branchRun }, null, 2), 'application/json')),
      btn('Open snapshots to branch', () => navigateWorkspace('snapshots')),
    );
    summary.append(actions);
    if (comparison.firstDivergence) {
      const first = comparison.firstDivergence;
      summary.append(create('p', `First divergence: step ${first.stepId}#${first.occurrence} · ${first.field} · ${first.explanation} · baseline ${JSON.stringify(first.baseline)} → candidate ${JSON.stringify(first.branch)}`));
    }
    content.append(summary);

    if (target) {
      const focused = box('lab-card focused-step');
      focused.append(
        create('strong', `Step ${target.stepId}#${target.occurrence} · ${target.status}`),
      );
      for (const diff of target.differences) {
        focused.append(
          create('code', `${diff.field}${diff.missingEvidence ? ' (missing evidence)' : ''}: baseline ${JSON.stringify(diff.baseline)} → candidate ${JSON.stringify(diff.branch)} · ${diff.explanation}`),
        );
      }
      const metrics = comparison.metrics.byStep[`${target.stepId}#${target.occurrence}`];
      if (metrics)
        focused.append(
          create('pre', JSON.stringify(metrics, null, 2)),
        );
      content.append(focused);
    }
    const list = box('lab-card');
    list.append(create('h3', `Aligned steps (${focus.length})`));
    for (const item of focus) {
      const line = box('comparison-row ' + item.status);
      line.append(create('b', `${item.stepId}#${item.occurrence} · ${item.status}`));
      for (const diff of item.differences) line.append(create('code', `${diff.field}: ${JSON.stringify(diff.baseline)} → ${JSON.stringify(diff.branch)} (${diff.explanation})`));
      if (!item.differences.length) line.append(create('small', 'No differences in aligned evidence.'));
      list.append(line);
    }
    content.append(list);
    if (baselineRun && branchRun) {
      const mapping = box('lab-card');
      mapping.append(create('strong', 'Address mapping and raw identities'));
      mapping.append(
        create('pre', JSON.stringify({
          baseline: (baselineRun.deployments ?? []).map((d) => ({ alias: d.alias, contract: d.contract, digest: d.verifiedCodeSha256 ?? d.artifactSha256 })),
          candidate: (branchRun.deployments ?? []).map((d) => ({ alias: d.alias, contract: d.contract, digest: d.verifiedCodeSha256 ?? d.artifactSha256 })),
        }, null, 2)),
      );
      content.append(mapping);
    }
  }

  render();
  if (initialRun && !runChoices().some(([id]) => id === initialRun)) {
    void fetchRun(initialRun).then(run => {
      requestedRun = run;
      if (root.isConnected) render();
    }).catch(e => warn(error, e));
  }
  return root;
}
