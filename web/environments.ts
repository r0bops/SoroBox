import { send, data, box, btn, alertBox, warn, field, input } from './lab-controls';
import { navigateWorkspace } from './routes';
import { create, openPanel, panel, notify } from './ui';
import type { CheckpointMeta } from '../src/core/lab-types';

function record(value: unknown): Record<string, unknown> {
  return (value ?? {}) as Record<string, unknown>;
}

function download(name: string, text: string, type = 'application/json') {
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

export { environmentsView } from './environment-studio';

export function snapshotsView() {
  const root = box('lab snapshots-view');
  const error = alertBox();
  const content = box('lab-stack');
  root.append(error, content);

  function confirmSigned(meta: CheckpointMeta, action: 'branch' | 'restore'): Promise<boolean> {
    if (!meta.signed) return Promise.resolve(true);
    return new Promise((resolve) => {
      openPanel(
        'Rebind signed test identities?',
        'This checkpoint came from a signed run. Temporary test signing keys are never stored or exported. Restoring creates a separately identified rebound run with fresh backend-managed test identities; it is not identical for signature enforcement.',
      );
      panel.append(
        create('p', `Checkpoint: ${meta.name} · ledger ${meta.sequence} · ${meta.signed ? 'signed' : 'unsigned'}`),
        box(
          'actions lab-actions',
          btn('Cancel', () => {
            panel.close();
            resolve(false);
          }),
          btn(action === 'branch' ? 'Create rebound branch' : 'Restore with rebound signers', () => {
            panel.close();
            resolve(true);
          }),
        ),
      );
    });
  }

  async function runCheckpointAction(action: 'branchCheckpoint' | 'restoreCheckpoint', meta: CheckpointMeta) {
    try {
      if (!meta.uncachedReadsReachable) {
        throw Error('This frozen checkpoint cannot be restored with live reads. Replay from its captured fixture instead; frozen restoration is unavailable for this source.');
      }
      const confirmed = await confirmSigned(meta, action === 'branchCheckpoint' ? 'branch' : 'restore');
      if (!confirmed) return;
      const result = await send(action, {
        checkpointId: meta.id,
        name: meta.name.slice(0, 55) + (action === 'restoreCheckpoint' ? ' restored' : ' branch'),
        rebind: meta.signed,
      });
      const run = result.run;
      notify('Restored into a fresh private worker.');
      if (run) navigateWorkspace('playground', 'run/' + run.id);
    } catch (e) {
      warn(error, e);
    }
  }

  function openImportBranch() {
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
        if (file.size > 32 * 1024 * 1024) throw Error('Portable branches are limited to 32 MiB.');
        const branch = JSON.parse(await file.text());
        const result = await send('previewBranch', { branch });
        const preview = record(result.preview);
        openPanel('Import portable branch', 'Preview compatibility before creating anything. Import creates a copy in this project; the source profile is not changed.');
        panel.append(
          create('pre', JSON.stringify(preview, null, 2)),
        );
        const message = alertBox();
        const rebind = create('input');
        rebind.type = 'checkbox';
        const rebindLabel = create('label');
        rebindLabel.append(rebind, ' Explicitly rebind signed test identities on restore (derived, not identical for signature checks)');
        const restore = create('input');
        restore.type = 'checkbox';
        restore.checked = true;
        const restoreLabel = create('label');
        restoreLabel.append(restore, ' Start a fresh private worker after import');
        const doImport = btn('Import branch as a copy', async () => {
          doImport.disabled = true;
          try {
            if (record(preview.compatibility).supported !== true) throw Error('Branch is not compatible with this backend.');
            if (preview.rebindRequired === true && restore.checked && !rebind.checked)
              throw Error('This signed branch requires explicit signer rebinding to restore. Check rebinding or import without restoring.');
            const imported = await send('importBranch', {
              branch,
              restore: restore.checked,
              rebindSigners: rebind.checked,
            });
            panel.close();
            notify('Portable branch imported as a copy.');
            const run = imported.run;
            if (run) navigateWorkspace('playground', 'run/' + run.id);
            else void load();
          } catch (e) {
            warn(message, e);
            doImport.disabled = false;
          }
        });
        panel.append(
          create('p', `Branch ${String(preview.name)} · artifacts ${String((preview.artifacts as unknown[] | undefined)?.length ?? 0)} · actors ${String(record(preview.counts).actors)} · entries ${String(record(preview.counts).entries)}`),
          rebindLabel,
          restoreLabel,
          message,
          box('actions lab-actions', btn('Cancel', () => panel.close()), doImport),
        );
      } catch (e) {
        warn(error, e);
      }
    };
    picker.click();
  }

  async function load() {
    try {
      const result = await send('listBundles', {});
      void result;
    } catch {
      /* snapshot list still renders from synced state */
    }
    render();
  }

  function render() {
    content.replaceChildren();
    const checkpoints = data.checkpoints ?? [];
    const toolbar = box('actions lab-actions');
    toolbar.append(
      btn('Import portable branch', openImportBranch),
      btn('Refresh snapshots', () => void load()),
    );
    content.append(toolbar);
    content.append(
      box(
        'lab-card',
        create('strong', 'Snapshots and portable branches'),
        create('p', 'Durable checkpoints include complete private worker state (ledger entries including positive and absent reads, tombstones, overrides, TTL metadata, clock, deployments and uploads) with a content hash and quotas. Restoring always allocates a fresh worker and keeps the original immutable. Export a branch to move a copy to another profile; worker identities, tokens and signing keys are never included.'),
      ),
    );
    if (!checkpoints.length) {
      content.append(
        box(
          'lab-card',
          create('strong', 'No durable checkpoints yet'),
          create('p', 'Start an interactive private session in Playground and choose Save checkpoint. Captured offline fixtures replay without a checkpoint and remain separate from live checkpoints.'),
        ),
      );
      return;
    }
    for (const meta of checkpoints) {
      const card = box('lab-card checkpoint-card');
      const head = box('lab-inline');
      head.append(
        create('strong', meta.name),
        create('small', ` · ${meta.mode} · schema v${meta.schemaVersion} · ${meta.sizeBytes} bytes`),
      );
      card.append(head);
      card.append(
        create('p', `Parent run ${meta.runId}${meta.parentCheckpointId ? ` · parent checkpoint ${meta.parentCheckpointId}` : ''} · fork clock ${meta.sequence} @ ${meta.timestamp} · ${meta.steps} recorded step(s)`),
        create('p', `Protocol ${meta.protocol} · network ${meta.networkPassphrase === 'Test SDF Network ; September 2015' ? 'Stellar testnet' : meta.networkPassphrase} · signer requirement: ${meta.signed ? 'signed checkpoint — explicit signer rebinding required on restore' : 'unsigned trusted-local'} · source reachability: ${meta.uncachedReadsReachable ? 'live reads reachable' : 'frozen source only — restore is reported unavailable; replay from fixture'}`),
        create('code', `id ${meta.id} · content ${meta.contentHash.slice(0, 16)}…`),
      );
      const actions = box('actions lab-actions');
      actions.append(
        btn('Branch to new worker', () => void runCheckpointAction('branchCheckpoint', meta)),
        btn('Restore to new worker', () => void runCheckpointAction('restoreCheckpoint', meta)),
        btn('Export portable branch', async () => {
          try {
            const result = await send('exportBranch', { checkpointId: meta.id, name: meta.name });
            download(`${meta.name.replace(/[^a-z0-9_-]+/gi, '-')}.branch.json`, String(result.encoded ?? JSON.stringify(result.branch)), 'application/json');
            notify('Portable branch exported.');
          } catch (e) {
            warn(error, e);
          }
        }),
        btn('Rename', () => {
          openPanel('Rename checkpoint', 'Labels are display metadata; content and evidence hashes do not change.');
          const name = input(meta.name);
          name.setAttribute('aria-label', 'Checkpoint name');
          const message = alertBox();
          const save = btn('Save name', async () => {
            save.disabled = true;
            try {
              await send('renameCheckpoint', { checkpointId: meta.id, name: name.value.trim() });
              panel.close();
              notify('Checkpoint renamed.');
              render();
            } catch (e) {
              warn(message, e);
              save.disabled = false;
            }
          });
          panel.append(field('Checkpoint name', name), message, box('actions', btn('Cancel', () => panel.close()), save));
        }),
        btn('Delete checkpoint', () => {
          openPanel('Delete durable checkpoint?', 'Deletion is blocked while another checkpoint, saved scenario or run references it. This cannot be undone.');
          const message = alertBox();
          const confirm = btn('Delete checkpoint', async () => {
            confirm.disabled = true;
            try {
              await send('deleteCheckpoint', { checkpointId: meta.id });
              panel.close();
              notify('Checkpoint deleted.');
              render();
            } catch (e) {
              warn(message, e);
              confirm.disabled = false;
            }
          });
          panel.append(message, box('actions', btn('Cancel', () => panel.close()), confirm));
        }),
      );
      card.append(actions);
      content.append(card);
    }
  }

  render();
  void send('listBundles', {})
    .then(() => render())
    .catch(() => {});
  return root;
}
