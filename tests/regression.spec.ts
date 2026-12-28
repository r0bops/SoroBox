import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const local = 'http://127.0.0.1:5192';
const url = local + '/sandbox?flow=failed-tx';
const sample = 'web/public/failed-tx.sorobox.json';

test('local replay requires the project session and rejects modified evidence before execution', async ({
  page,
  request,
}) => {
  const altered = JSON.parse(await readFile(sample, 'utf8'));
  altered.result.fixed.writes = 99;
  const response = await request.post(local + '/api/playground/lab/regression', {
    headers: { Origin: local },
    data: altered,
  });
  expect(response.status()).toBe(403);
  await page.goto(url);
  const dialog = page.getByRole('dialog');
  const open = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Open regression file' }).click();
  await (
    await open
  ).setFiles({
    name: 'tampered.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(altered)),
  });
  await expect(dialog.getByRole('status')).toContainText('digest mismatch');
  await dialog.getByRole('button', { name: 'Paste a failed testnet TX' }).click();
  await dialog.getByLabel('Failed testnet transaction hash').fill('abc');
  await dialog.getByRole('button', { name: 'Reproduce and compare' }).click();
  await expect(dialog.getByRole('status')).toContainText('64-character');
});

test('export and reopen a regression on real offline workers without a public write', async ({ page }) => {
  test.skip(process.env.SOROBOX_LIVE_WORKER !== '1', 'Requires the Protocol 30 worker');
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Replay on private worker' }).click();
  await expect(dialog).toContainText('Verified offline · 0 upstream requests', { timeout: 80000 });
  await expect(dialog).toContainText('Fixed · PASS');
  await dialog.getByText('Storage change 1', { exact: true }).click();
  await expect(dialog).toContainText('contract_instance');
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await dialog.getByRole('button', { name: /Export regression/ }).click();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download regression fixture' }).click();
  const file = await (await download).path();
  await page.goto(url);
  const open = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Open regression file' }).click();
  await (await open).setFiles(file);
  await expect(dialog).toContainText('View only · Not replayed');
  await dialog.getByRole('button', { name: 'Replay on private worker' }).click();
  await expect(dialog).toContainText('Verified offline · 0 upstream requests', { timeout: 80000 });
  await expect(dialog.getByRole('table')).toContainText('151,645');
  await dialog.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(page.locator('.recorded-preview')).toContainText('deposit_accepted');
  await expect(page.locator('h1')).toHaveText('Inspector');
  expect(errors).toEqual([]);
});

test('local tools remain available if the walkthrough cannot load', async ({ page }) => {
  await page.route('**/failed-tx.sorobox.json', (route) => route.abort('failed'));
  await page.goto(url);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Open regression file' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Replay on private worker' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Paste a failed testnet TX' }).click();
  await expect(dialog.getByLabel('Failed testnet transaction hash')).toBeVisible();
  await dialog.getByRole('button', { name: 'Back' }).click();
  await expect(dialog).toBeHidden();
});

test('pinning the candidate saves its exact digest in the selected project', async ({ page }) => {
  await page.goto(local + '/sandbox');
  await page.locator('.summary').getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Project name').fill('Proof candidate');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('h1')).toHaveText('Proof candidate', { timeout: 15000 });
  await page.locator('.proof-link').click();
  await dialog.getByRole('button', { name: '02 Compare' }).click();
  await dialog.getByRole('button', { name: 'Pin as version' }).click();
  await expect(dialog).toHaveAccessibleName('Pin artifact as a contract version');
  const { result } = JSON.parse(await readFile(sample, 'utf8'));
  await expect(dialog).toContainText(result.fixed.sha256.slice(0,12));
  await dialog.getByLabel('Version label').fill('Deposit candidate');
  await dialog.getByRole('button', {name:'Register version'}).click();
  await expect(page.locator('.versions-view')).toContainText(result.fixed.sha256);
  await expect(page.locator('.versions-view')).toContainText('Deposit candidate');
});
