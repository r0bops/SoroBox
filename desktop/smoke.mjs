import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import electron from 'electron';

if (process.platform !== 'linux') throw Error('Run the isolated desktop smoke test on Linux.');
const dir = await mkdtemp(join(tmpdir(), 'sorobox-desktop-'));
try {
  for (const phase of ['create', 'restore']) {
    const child = spawn(electron, ['desktop', '--smoke', '--' + phase], {
      stdio: 'inherit',
      timeout: 60000,
      env: {
        ...process.env,
        SOROBOX_DESKTOP_DATA: join(dir, 'data'),
        SOROBOX_SMOKE_PROFILE: join(dir, 'profile'),
      },
    });
    const [code, signal] = await once(child, 'exit');
    if (code !== 0) throw Error('Desktop smoke test failed: ' + (signal ?? code));
  }
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
