import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const origin = 'http://127.0.0.1:5192';

test('M01 local timing: three fresh attempts from New project to first rendered private simulation', async ({
  browser,
}) => {
  test.skip(process.env.SOROBOX_TIMING !== '1', 'Set SOROBOX_TIMING=1 with a private worker to record timing.');
  test.setTimeout(420000);
  const attempts: Array<{ attempt: number; project: string; elapsedMs: number; targetMs: number; workerStarted: boolean; cleanup: string }> = [];
  for (let i = 1; i <= 3; i++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const project = `Timing attempt ${i}`;
    let projectId = '';
    try {
      await page.goto(origin + '/sandbox');
      await page.locator('header .menu').click();
      const dialog = page.getByRole('dialog');
      const start = Date.now();
      await dialog.getByText('New project', { exact: true }).click();
      await dialog.getByRole('button', { name: /Upload local WASM/ }).click();
      await dialog.locator('input[type=file]').setInputFiles(resolve('artifacts/checkpoint1/sorobox_statebox.wasm'));
      await dialog.getByLabel('Project name').fill(project);
      await dialog.getByRole('button', { name: 'Create project and inspect WASM' }).click();
      await expect(page.getByRole('dialog')).toHaveAccessibleName('Local WASM inspected', { timeout: 20000 });
      await page.getByRole('dialog').getByRole('button', { name: 'Open typed deployment plan' }).click();
      await expect(page.locator('h1')).toHaveText('Playground', { timeout: 15000 });
      projectId = await page.evaluate(() => (history.state?.sandbox?.project as string | undefined) ?? '');
      await page.getByRole('button', { name: 'New environment', exact: true }).click();
      const envDialog = page.getByRole('dialog');
      await envDialog.getByLabel('Environment name').fill('Timing env ' + i);
      await envDialog.getByRole('button', { name: 'Save environment' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.locator('.center').getByRole('button', { name: 'Start worker' }).click();
      await expect(page.getByRole('heading', { name: 'Review deployment' })).toBeVisible({ timeout: 120000 });
      await page.getByRole('button', { name: 'Deploy privately' }).click();
      const lab = page.locator('.center');
      await expect(lab.locator('.bench-editor')).toBeVisible({ timeout: 60000 });
      await lab.locator('.bench-editor').getByLabel('Function', { exact: true }).selectOption('get');
      await lab.locator('.bench-editor').getByRole('button', { name: 'Simulate' }).click();
      await expect(lab.locator('.lab-value')).toContainText('0', { timeout: 60000 });
      const elapsedMs = Date.now() - start;
      await lab.getByRole('button', { name: 'Stop & clean up' }).first().click();
      await expect(page.getByText(/Cleanup complete/).first()).toBeAttached({ timeout: 30000 });
      attempts.push({ attempt: i, project, elapsedMs, targetMs: 300000, workerStarted: true, cleanup: 'Complete' });
    } finally {
      if (projectId) {
        try {
          const response = await context.request.get(origin + '/api/playground/lab', {
            headers: { 'X-SoroBox-Project': projectId },
          });
          const state = (await response.json()) as { live?: Array<{ id: string; revision: number }>; csrf?: string };
          for (const run of state.live ?? []) {
            await context.request.post(origin + '/api/playground/lab', {
              headers: {
                'X-SoroBox-Project': projectId,
                'X-SoroBox-Session': state.csrf ?? '',
                'Content-Type': 'application/json',
                Origin: origin,
              },
              data: { action: 'stop', id: run.id, revision: run.revision, requestId: crypto.randomUUID() },
            });
          }
        } catch {
          /* best-effort cleanup of this attempt's owned worker */
        }
      }
      await context.close();
    }
  }
  const summary = {
    recordedAt: new Date().toISOString(),
    environment: 'local Linux prepared checkout, Chromium headless, real private worker over host relay',
    note: 'Automated local timing only; an observed newcomer session remains a separate external gate.',
    targetMs: 300000,
    attempts,
    meanMs: Math.round(attempts.reduce((sum, item) => sum + item.elapsedMs, 0) / attempts.length),
    maxMs: Math.max(...attempts.map((item) => item.elapsedMs)),
  };
  if (process.env.SOROBOX_TIMING_OUT) {
    mkdirSync(dirname(resolve(process.env.SOROBOX_TIMING_OUT)), { recursive: true });
    writeFileSync(resolve(process.env.SOROBOX_TIMING_OUT), JSON.stringify(summary, null, 2) + '\n');
  }
  console.log('M01 timing summary', JSON.stringify(summary));
  expect(attempts).toHaveLength(3);
  for (const attempt of attempts) expect(attempt.elapsedMs).toBeLessThan(300000);
});
