import { create, openPanel, panel, notify } from './ui';

export interface DesktopDiagnostics {
  format: string;
  version: number;
  generatedAt: string;
  app: { version: string; desktopVersion: string; backendVersion: string };
  platform: { os: string; arch: string; node: string };
  ready: boolean;
  offlineWorkspace: boolean;
  workersAvailable: boolean;
  checks: Array<{
    id: string;
    label: string;
    required: boolean;
    status: 'ok' | 'warn' | 'fail';
    detail: string;
    repair?: string;
  }>;
  supportReport: string;
}

interface DesktopGrant {
  id: string;
  label: string;
  trusted: boolean;
  reasons: string[];
  grantedAt: string;
  trustedAt: string | null;
  revokedAt: string | null;
  reviewedConfigDigest: string | null;
  review: {
    canonicalRoot: string;
    configurationDigest: string;
    files: Array<{ relativePath: string; sha256: string; bytes: number }>;
    warnings: string[];
    explanation: string;
    candidates: Array<{ name: string; relativeDir: string; soroban: boolean; cdylib: boolean; version?: string; license?: string }>;
  } | null;
}

interface DesktopBuildResult {
  state: 'ok' | 'failed' | 'cancelled' | 'untrusted' | 'configuration-changed' | 'busy';
  ok?: boolean;
  code?: string;
  error?: string;
  message?: string;
  diagnostics?: Array<{ level: string; message: string; file?: string; line?: number; column?: number; code?: string }>;
  durationMs?: number;
  crate?: string;
  wasm?: { fileName: string; sha256: string; bytes: number; base64: string };
  configurationDigest?: string;
}

interface DesktopBridge {
  installUpdate(): Promise<string>;
  platform: string;
  getDiagnostics(): Promise<DesktopDiagnostics>;
  importProject(): Promise<{ cancelled: boolean; project?: { id: string; name: string } }>;
  exportProject(projectId: string, includeReports: boolean): Promise<{ cancelled: boolean; saved?: boolean; bytes?: number }>;
  copyText(text: string): Promise<boolean>;
  grantFolder(): Promise<{ cancelled: boolean; grant?: DesktopGrant }>;
  listGrants(): Promise<{ grants: DesktopGrant[] }>;
  approveGrant(grantId: string, reviewedConfigDigest: string): Promise<{ grant: DesktopGrant }>;
  revokeGrant(grantId: string): Promise<{ grant: DesktopGrant }>;
  forgetGrant(grantId: string): Promise<{ removed: boolean }>;
  readGrantSource(grantId: string, relativePath: string): Promise<{ relativePath: string; text: string }>;
  buildRust(payload: { grantId: string; contract: string; reviewedConfigDigest: string }): Promise<DesktopBuildResult>;
  cancelBuild(): Promise<{ cancelled: boolean }>;
  startWatch(grantId: string, intervalMs?: number): Promise<{ watching: boolean; intervalMs?: number }>;
  stopWatch(): Promise<{ watching: boolean }>;
  onWorkspaceChanged(callback: (payload: { grantId: string; paths: string[]; configurationDigest: string }) => void): () => void;
}

declare global {
  interface Window {
    soroboxDesktop?: DesktopBridge;
  }
}

const firstRunKey = 'sorobox.desktop.readiness.v1';

export function desktopBridge() {
  return typeof window !== 'undefined' && window.soroboxDesktop ? window.soroboxDesktop : undefined;
}

export function desktopReadinessCard(options: { compact?: boolean } = {}) {
  const card = create('section');
  card.className = 'desktop-readiness' + (options.compact ? ' compact' : '');
  card.setAttribute('aria-label', 'Desktop readiness diagnostics');
  const heading = create('h2', 'Desktop readiness');
  const summary = create('p', 'Checking this computer for required and optional runtime pieces…');
  const list = create('ul');
  list.className = 'desktop-checks';
  const actions = create('div');
  actions.className = 'actions';
  const report = create('textarea');
  report.className = 'desktop-report';
  report.readOnly = true;
  report.hidden = true;
  report.setAttribute('aria-label', 'Redacted support report');
  card.append(heading, summary, list, actions, report);

  const load = async () => {
    const bridge = desktopBridge();
    if (!bridge) {
      summary.textContent = 'Desktop diagnostics are available in the installed desktop app.';
      actions.replaceChildren();
      return;
    }
    summary.textContent = 'Checking required runtime pieces and optional developer tools…';
    list.replaceChildren();
    actions.replaceChildren();
    try {
      const diag = await bridge.getDiagnostics();
      const nativeWindows = diag.platform.os === 'win32';
      summary.textContent = !diag.ready
        ? 'A required component is missing. Review the checks below.'
        : nativeWindows
          ? 'Windows workspace ready. Open SoroBox (WSL2) to run private workers.'
          : diag.workersAvailable
            ? 'The workspace and private worker tools are ready.'
            : 'Offline workspace ready. Check the optional tools below before starting a worker.';
      for (const check of diag.checks) {
        const item = create('li');
        item.className = 'desktop-check ' + check.status;
        const badge = create('strong', check.status === 'ok' ? 'OK' : check.status === 'warn' ? 'OPTIONAL' : 'BLOCKED');
        const label = create('span', `${check.label}${check.required ? ' (required)' : ''}: ${check.detail}`);
        item.append(badge, label);
        if (check.repair) item.append(create('small', 'Next: ' + check.repair));
        list.append(item);
      }
      const retry = create('button', 'Retry diagnostics');
      retry.onclick = () => void load();
      const copy = create('button', 'Copy redacted support report');
      copy.onclick = async () => {
        try {
          const ok = await bridge.copyText(diag.supportReport);
          report.hidden = !ok;
          report.value = diag.supportReport;
          if (ok) notify('Copied redacted support report.');
          else {
            report.select();
            notify('Select the report text below and copy it.');
          }
        } catch {
          report.hidden = false;
          report.value = diag.supportReport;
          report.select();
          notify('Select the report text below and copy it.');
        }
      };
      const show = create('button', 'Show support report');
      show.onclick = () => {
        report.hidden = !report.hidden;
        report.value = diag.supportReport;
      };
      actions.append(retry, copy, show);
      if (!diag.workersAvailable) {
        const note = create('p', nativeWindows
          ? 'To move a project to the Linux workspace, export it, close this window and open SoroBox (WSL2) from Start. Import your project there. The portable app accepts --wsl.'
          : 'Files, calculations, saved projects and reports stay available offline. Retry diagnostics after fixing the worker prerequisites.');
        note.className = 'desktop-note';
        card.append(note);
      }
    } catch (error) {
      summary.textContent = 'Diagnostics could not be loaded: ' + (error instanceof Error ? error.message : 'unknown error');
      const retry = create('button', 'Retry diagnostics');
      retry.onclick = () => void load();
      actions.replaceChildren(retry);
    }
  };
  actions.replaceChildren();
  const initial = create('button', 'Run diagnostics');
  initial.onclick = () => void load();
  actions.append(initial);
  if (options.compact) void load();
  return card;
}

export function desktopSettingsCard() {
  const host = create('div');
  host.className = 'desktop-settings-stack';
  host.append(desktopReadinessCard({ compact: true }));
  const bridge = desktopBridge();
  if (bridge) {
    host.append(desktopBackupCard());
    const updates = create('section');
    updates.className = 'lab-card';
    const note = create('p', 'Keep the signed update JSON beside the matching package. SoroBox checks both before asking to install.');
    note.setAttribute('role', 'status');
    const install = create('button', 'Verify local update');
    install.onclick = async () => {
      install.disabled = true;
      try { note.textContent = await bridge.installUpdate(); }
      catch (error) { note.textContent = error instanceof Error ? error.message : 'Update verification failed.'; }
      finally { install.disabled = false; }
    };
    const releases = create('a', 'GitHub Releases');
    releases.href = 'https://github.com/r0bops/SoroBox/releases';
    releases.target = '_blank';
    releases.rel = 'noopener noreferrer';
    updates.append(create('h2', 'Desktop updates'), note, install, releases);
    host.append(updates);
    host.append(desktopRustProjectCard());
  }
  return host;
}

// --- Data recovery: scheduled backups, validation and restore preview ---
export function desktopBackupCard() {
  const card = create('section');
  card.className = 'desktop-readiness';
  card.setAttribute('aria-label', 'Desktop data recovery and backups');
  const heading = create('h2', 'Data location, backups and restore');
  const summary = create('p', 'Loading backup status…');
  const details = create('div');
  const actions = create('div');
  actions.className = 'actions';
  const report = create('pre');
  report.hidden = true;
  card.append(heading, summary, details, actions, report);
  async function refresh(statusMessage = '') {
    try {
      const response = await fetch('/api/desktop/backups', { cache: 'no-store' });
      if (!response.ok) throw Error('Backup endpoint unavailable.');
      const info = (await response.json()) as {
        location: string;
        backupLocation: string;
        retention: number;
        intervalHours: number;
        lastBackup: string | null;
        totalBackups: number;
        backups: Array<{ name: string; createdAt: string; files: number; totalBytes: number }>;
        coverage: string;
        browserFilesNote: string;
        restoreNote: string;
      };
      summary.textContent =
        (statusMessage ? statusMessage + ' · ' : '') +
        `Workspace: ${info.location} · Backups: ${info.totalBackups}/${info.retention} · Every ${info.intervalHours}h · Latest: ${info.lastBackup ? new Date(info.lastBackup).toLocaleString() : 'none yet'}`;
      details.replaceChildren();
      details.append(
        create('p', 'Data location: ' + info.location),
        create('p', 'Backup location: ' + info.backupLocation),
        create('p', 'Coverage: ' + info.coverage),
        create('p', 'Browser files: ' + info.browserFilesNote),
        create('p', 'Restore policy: ' + info.restoreNote),
      );
      if (!info.backups.length) details.append(create('p', 'No validated backups are available yet.'));
      for (const backup of info.backups) {
        const line = create('div');
        line.className = 'desktop-check ok';
        line.append(
          create('strong', new Date(backup.createdAt).toLocaleString()),
          create('span', ` ${backup.files} file(s) · ${Math.round(backup.totalBytes / 1024)} KiB · ${backup.name}`),
        );
        const validate = create('button', 'Validate');
        validate.onclick = async () => {
          try {
            const check = await fetch('/api/desktop/backups/validate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: backup.name }),
            });
            const result = (await check.json()) as { valid?: boolean; error?: { message?: string } };
            if (!check.ok) throw Error(result.error?.message ?? 'Validation failed.');
            await refresh('Backup validated: every digest and SQLite integrity check passed.');
          } catch (error) {
            report.hidden = false;
            report.textContent = error instanceof Error ? error.message : 'Backup validation failed.';
          }
        };
        const restore = create('button', 'Restore preview & new profile');
        restore.onclick = async () => {
          const preview = await fetch('/api/desktop/backups/validate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: backup.name }),
          });
          const previewBody = (await preview.json()) as { valid?: boolean; files?: number; totalBytes?: number; error?: { message?: string } };
          if (!preview.ok) {
            report.hidden = false;
            report.textContent = previewBody.error?.message ?? 'Restore preview failed.';
            return;
          }
          openPanel(
            'Restore backup to a new profile',
            `Validated ${previewBody.files ?? 0} file(s), ${Math.round((previewBody.totalBytes ?? 0) / 1024)} KiB. The active profile is not modified; restore creates a new profile directory. Browser Files require a separate project export.`,
          );
          const message = create('p');
          message.setAttribute('role', 'status');
          const confirm = create('button', 'Restore to a new profile');
          confirm.className = 'primary';
          confirm.onclick = async () => {
            confirm.disabled = true;
            try {
              const response = await fetch('/api/desktop/backups/restore', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: backup.name }),
              });
              const result = (await response.json()) as { target?: string; files?: number; next?: string; error?: { message?: string } };
              if (!response.ok || !result.target) throw Error(result.error?.message ?? 'Restore failed.');
              message.textContent = `Restored ${result.files ?? 0} file(s) to a new profile: ${result.target}. ${result.next ?? ''}`;
              await refresh('Backup restored to a new profile.');
            } catch (error) {
              message.textContent = error instanceof Error ? error.message : 'Restore failed.';
              confirm.disabled = false;
            }
          };
          const cancelRestore = create('button', 'Cancel');
          cancelRestore.onclick = () => panel.close();
          panel.append(message, cancelRestore, confirm);
        };
        line.append(validate, restore);
        details.append(line);
      }
    } catch (error) {
      summary.textContent = 'Backup information is unavailable: ' + (error instanceof Error ? error.message : 'unknown error');
    }
  }
  const createButton = create('button', 'Back up now');
  createButton.onclick = async () => {
    createButton.disabled = true;
    try {
      const response = await fetch('/api/desktop/backups/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const result = (await response.json()) as { created?: boolean; reason?: string; files?: number; error?: { message?: string } };
      if (!response.ok) throw Error(result.error?.message ?? 'Backup failed.');
      await refresh(result.created ? `Created backup with ${result.files ?? 0} file(s).` : result.reason);
    } catch (error) {
      report.hidden = false;
      report.textContent = error instanceof Error ? error.message : 'Backup failed.';
    } finally {
      createButton.disabled = false;
    }
  };
  const refreshButton = create('button', 'Refresh backups');
  refreshButton.onclick = () => void refresh();
  actions.append(createButton, refreshButton);
  void refresh();
  return card;
}

// --- Trusted local Rust project integration (desktop path) ---
export function desktopRustProjectCard(options: { onReviewBuild?: (sha256: string) => void } = {}) {
  const card = create('section');
  card.className = 'desktop-readiness rust-projects';
  card.setAttribute('aria-label', 'Local Rust and Soroban projects');
  const heading = create('h2', 'Local Rust / Soroban projects');
  const note = create(
    'p',
    'Grant a folder with the native picker. Discovery reads manifests without executing code; building runs Cargo build scripts and procedural macros as local code and requires explicit trust bound to the exact configuration digest. Builds use a fixed argument vector, the pinned wasm32v1-none target, locked offline dependencies and an isolated target directory. Network dependency preparation is a separate reviewed step (not automatic).',
  );
  const list = create('div');
  const status = create('p');
  status.setAttribute('role', 'status');
  const actions = create('div');
  actions.className = 'actions';
  const grantButton = create('button', 'Grant Cargo folder…');
  grantButton.className = 'primary';
  card.append(heading, note, actions, status, list);
  const bridge = desktopBridge()!;
  const active = new Map<string, { running: boolean; pending: boolean; generation: number; watch: boolean; watching: boolean; last?: DesktopBuildResult }>();
  let unsubscribe: (() => void) | undefined;

  async function uploadAndRegister(grant: DesktopGrant, crate: string, result: DesktopBuildResult, host: HTMLElement) {
    if (!result.wasm) return;
    const message = create('p');
    message.setAttribute('role', 'status');
    const register = create('button', 'Register version in this project');
    register.onclick = async () => {
      register.disabled = true;
      message.textContent = 'Uploading verified WASM and comparing ABI…';
      try {
        const lab = await import('./lab-controls');
        const storage = await import('./storage');
        await lab.syncLab();
        const bytes = Uint8Array.from(atob(result.wasm!.base64), (c) => c.charCodeAt(0));
        const response = await fetch('/api/playground/artifacts', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/wasm',
            'X-SoroBox-Playground': 'save',
            'X-SoroBox-Playground-File': encodeURIComponent(result.wasm!.fileName),
            ...(storage.projectId ? { 'X-SoroBox-Project': storage.projectId } : {}),
            'X-SoroBox-Session': lab.data.csrf!,
          },
          body: bytes,
        });
        const saved = (await response.json()) as { artifact?: { id: string; sha256: string; fileName: string }; error?: { message?: string } };
        if (!response.ok || !saved.artifact) throw Error(saved.error?.message ?? 'Artifact upload failed.');
        if (saved.artifact.sha256 !== result.wasm!.sha256) throw Error('Uploaded WASM differs from the reviewed build.');
        const before = (await lab.send('listVersions', {})) as { contracts?: Array<{ id: string; name: string; currentVersionId: string | null; versions: Array<{ id: string; artifactPin: { sha256: string } }> }> };
        const existing = before.contracts?.find((item) => item.name === crate);
        const current = existing?.versions.find((version) => version.id === existing.currentVersionId);
        const registered = (await lab.send('registerVersion', {
          ...(existing ? { contractId: existing.id } : { contractName: crate }),
          artifactId: saved.artifact.id,
          label: 'rust-' + saved.artifact.sha256.slice(0, 8),
          provenance: { kind: 'rust-build', source: `desktop cargo build --locked --release --target wasm32v1-none --package ${crate}` },
        })) as { created?: boolean; version?: { id: string } };
        if (!registered.created) message.textContent = 'Rebuilt bytes match the pinned artifact; no new version was needed.';
        else if (existing && current && registered.version) {
          const diff = (await lab.send('compareAbi', { versionA: current.id, versionB: registered.version.id })) as { comparison?: { classification?: string; counts?: Record<string, number> } };
          message.textContent = `Pinned new version ${saved.artifact.sha256.slice(0, 12)}… · ABI review: ${diff.comparison?.classification ?? 'unknown'} (breaking ${diff.comparison?.counts?.breaking ?? '?'}, additive ${diff.comparison?.counts?.additive ?? '?'}). Current and baseline pointers were not moved; review the ABI and set the pointer explicitly.`;
        } else message.textContent = `Registered contract ${crate} with version ${saved.artifact.sha256.slice(0, 12)}…`;
        await lab.syncLab();
        if (options.onReviewBuild) {
          const review = create('button', 'Test this build in a suite');
          review.onclick = () => options.onReviewBuild!(result.wasm!.sha256);
          register.replaceWith(review);
        }
      } catch (error) {
        message.textContent = error instanceof Error ? error.message : 'Registration failed.';
      } finally {
        register.disabled = false;
      }
    };
    host.append(message, register);
  }

  async function runBuild(grant: DesktopGrant, crate: string, host: HTMLElement) {
    const state = active.get(grant.id) ?? { running: false, pending: false, generation: 0, watch: false, watching: false };
    active.set(grant.id, state);
    if (state.running) {
      state.pending = true;
      return;
    }
    if (!grant.review) {
      host.textContent = 'Discovery is unavailable for this grant; forget and re-grant the folder.';
      return;
    }
    state.running = true;
    const generation = ++state.generation;
    const output = host;
    output.replaceChildren(create('p', `Building ${crate} offline (fixed argv, isolated target)…`));
    const cancel = create('button', 'Cancel build');
    cancel.onclick = () => void bridge.cancelBuild();
    output.append(cancel);
    try {
      const result = await bridge.buildRust({
        grantId: grant.id,
        contract: crate,
        reviewedConfigDigest: grant.review.configurationDigest,
      });
      state.running = false;
      const latest = generation === state.generation;
      state.last = result;
      if (!latest && state.pending) {
        state.pending = false;
        void runBuild(grant, crate, host);
        return;
      }
      state.pending = false;
      output.replaceChildren();
      if (result.state === 'configuration-changed' || result.state === 'untrusted') {
        output.append(create('p', result.message ?? 'Trust is required for the current configuration.'));
        await refresh();
        return;
      }
      if (result.state !== 'ok' || !result.wasm) {
        output.append(create('strong', `Build ${result.state}: ${result.error ?? result.message ?? result.code ?? 'failed'}`));
        for (const diagnostic of (result.diagnostics ?? []).slice(0, 40)) {
          const location = diagnostic.file ? `${diagnostic.file}${diagnostic.line ? `:${diagnostic.line}${diagnostic.column ? `:${diagnostic.column}` : ''}` : ''} · ` : '';
          output.append(create('code', `${diagnostic.level.toUpperCase()} ${location}${diagnostic.message}`));
        }
        output.append(create('p', 'Source edits and the last good WASM were preserved.'));
        return;
      }
      output.append(
        create('strong', `Build succeeded · ${result.crate} · ${result.wasm.sha256} (${result.wasm.bytes} bytes, ${result.durationMs}ms)`),
        create('p', 'Rebuilt identical bytes are deduplicated by digest; a changed digest is offered for ABI review before switching pointers.'),
      );
      await uploadAndRegister(grant, crate, result, output);
    } catch (error) {
      state.running = false;
      output.replaceChildren(create('p', error instanceof Error ? error.message : 'Build failed.'));
    }
  }

  function renderGrant(grant: DesktopGrant): HTMLElement {
    const card = create('div');
    card.className = 'desktop-check ' + (grant.trusted ? 'ok' : 'warn');
    const head = create('div');
    head.append(create('strong', grant.label), create('span', ` · ${grant.trusted ? 'TRUSTED' : 'UNTRUSTED'} · ${grant.review?.configurationDigest ?? 'no review'}`));
    card.append(head);
    if (!grant.review) {
      card.append(create('p', grant.reasons.join(' ') || 'Grant cannot be discovered.'));
      return card;
    }
    card.append(create('p', `Configuration digest: ${grant.review.configurationDigest}`));
    card.append(create('p', 'Reviewed files: ' + grant.review.files.map((file) => file.relativePath).join(', ')));
    for (const warning of grant.review.warnings) card.append(create('small', 'Warning: ' + warning));
    const candidates = grant.review.candidates;
    card.append(create('p', 'Candidate crates: ' + (candidates.map((crate) => `${crate.name}${crate.soroban ? ' (soroban-sdk)' : ' (plain cdylib)'}${crate.license ? ` · ${crate.license}` : ''}`).join(', ') || 'none')));
    if (!grant.trusted) {
      const approve = create('button', 'Review & trust this exact configuration');
      approve.onclick = async () => {
        try {
          await bridge.approveGrant(grant.id, grant.review!.configurationDigest);
          await refresh('Workspace trusted for builds at this configuration digest.');
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : 'Approval failed.';
        }
      };
      card.append(approve);
      if (grant.reasons.length) card.append(create('p', 'Not trusted: ' + grant.reasons.join(' ')));
    }
    const revoke = create('button', 'Revoke trust');
    revoke.onclick = async () => {
      await bridge.revokeGrant(grant.id);
      await refresh('Trust revoked; watchers stopped for this grant.');
    };
    const forget = create('button', 'Forget folder');
    forget.onclick = async () => {
      await bridge.forgetGrant(grant.id);
      await refresh('Folder grant forgotten.');
    };
    card.append(revoke, forget);
    if (grant.trusted && candidates.length) {
      const selectCrate = create('select');
      selectCrate.setAttribute('aria-label', 'Cargo crate to build');
      for (const crate of candidates) selectCrate.append(new Option(crate.name, crate.name));
      const buildHost = create('div');
      buildHost.className = 'rust-build-output';
      const build = create('button', 'Build crate');
      build.className = 'primary';
      build.onclick = () => void runBuild(grant, selectCrate.value, buildHost);
      const watchLabel = create('label');
      const watch = create('input');
      watch.type = 'checkbox';
      watchLabel.append(watch, ' Watch local files (opt-in, coalesced single build; stops on revoke/close/project switch)');
      watch.onchange = async () => {
        const state = active.get(grant.id) ?? { running: false, pending: false, generation: 0, watch: false, watching: false };
        active.set(grant.id, state);
        if (watch.checked) {
          await bridge.startWatch(grant.id, 800);
          state.watch = true;
        } else {
          await bridge.stopWatch();
          state.watch = false;
        }
      };
      card.append(create('div'), selectCrate, build, watchLabel, buildHost);
    }
    return card;
  }

  let grants: DesktopGrant[] = [];
  async function refresh(message = '') {
    try {
      const result = await bridge.listGrants();
      grants = result.grants;
      list.replaceChildren();
      if (!grants.length) list.append(create('p', 'No folders granted yet. Granting is explicit and can be revoked or forgotten at any time.'));
      for (const grant of grants) list.append(renderGrant(grant));
      if (message) status.textContent = message;
      if (!unsubscribe) {
        unsubscribe = bridge.onWorkspaceChanged((payload) => {
          const state = active.get(payload.grantId);
          const grant = grants.find((item) => item.id === payload.grantId);
          if (!state?.watch || !grant) return;
          if (grant.review && payload.configurationDigest !== grant.review.configurationDigest) {
            status.textContent = 'Workspace configuration changed. Trust is revoked and watcher builds are stopped until you review and approve the new digest.';
            void bridge.stopWatch();
            state.watch = false;
            void refresh();
            return;
          }
          // Debounced coalesced rerun handled by runBuild's pending flag.
          const crate = state.last?.crate ?? (grant.review?.candidates[0]?.name || '');
          if (!crate) return;
          setTimeout(() => {
            const host = list.querySelector('.rust-build-output');
            void runBuild(grant, crate, (host as HTMLElement) ?? list);
          }, 400);
        });
      }
    } catch (error) {
      status.textContent = 'Folder grants unavailable: ' + (error instanceof Error ? error.message : 'unknown error');
    }
  }
  grantButton.onclick = async () => {
    grantButton.disabled = true;
    try {
      const result = await bridge.grantFolder();
      if (!result.cancelled) await refresh('Folder granted. Review the configuration digest and approve trust before building.');
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Folder grant failed.';
    } finally {
      grantButton.disabled = false;
    }
  };
  actions.append(grantButton);
  void refresh();
  return card;
}

export function maybeShowDesktopFirstRun() {
  const bridge = desktopBridge();
  if (!bridge) return;
  try {
    if (localStorage.getItem(firstRunKey) === 'done') return;
  } catch {}
  openPanel(
    'Desktop readiness',
    'SoroBox checks required runtime pieces and optional developer tools before you start. It never installs software or changes system settings automatically.',
  );
  const card = desktopReadinessCard({ compact: true });
  const continueButton = create('button', 'Continue to workspace');
  continueButton.className = 'primary';
  continueButton.onclick = () => {
    try {
      localStorage.setItem(firstRunKey, 'done');
    } catch {}
    const panel = document.querySelector<HTMLDialogElement>('#panel');
    panel?.close();
  };
  const container = document.querySelector<HTMLDialogElement>('#panel');
  container?.append(card, continueButton);
}

export async function importProjectThroughDesktop() {
  const bridge = desktopBridge();
  if (!bridge) return undefined;
  const result = await bridge.importProject();
  if (!result.cancelled) {
    notify('Imported project. Reload the workspace to open it.');
    return result.project;
  }
  return undefined;
}
