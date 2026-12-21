import { expect, test } from '@playwright/test';

// The API accepts 127.0.0.1 only. Use a separate browser origin to exercise
// the static build without the preview server's API responses masking errors.
test.use({ baseURL: 'http://localhost:5189' });

test.beforeEach(async ({ page }) => {
  page.on('request', (request) => {
    expect(new URL(request.url()).pathname).not.toMatch(/^\/api\//);
  });
});

test('browser projects survive creation, export with files, restore and reopening', async ({ page }) => {
  await page.goto('/sandbox');
  const menu = page.locator('header .menu');
  const dialog = page.getByRole('dialog');
  await menu.click();
  await dialog.getByText('New project').click();
  await dialog.getByLabel('Project name').fill('Hosted');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('h1')).toHaveText('Hosted');
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Hosted');
  await page.getByRole('navigation').getByRole('button', { name: 'Files', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload files' }).click();
  await (await chooser).setFiles({ name: 'example.txt', mimeType: 'text/plain', buffer: Buffer.from('Hello') });
  await expect(page.locator('.files-list')).toContainText('example.txt');
  await menu.click();
  await dialog.getByText('Export project').click();
  await dialog.getByLabel(/Include local files/).check();
  const download = page.waitForEvent('download');
  await dialog.getByText('Download project').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Hosted.sorobox.json');
  await dialog.getByLabel('Close', { exact: true }).click();
  await menu.click();
  await dialog.getByText('Import project').click();
  await dialog.getByLabel('Project file').setInputFiles(await file.path());
  await dialog.getByLabel('Project name').fill('Restored');
  await dialog.getByText('Restore as new project').click();
  await expect(page.locator('h1')).toHaveText('Restored');
  await page.getByRole('navigation').getByRole('button', { name: 'Files', exact: true }).click();
  await page.locator('.files-list').getByText('example.txt').click();
  await expect(dialog.locator('pre')).toHaveText('Hello');
  await dialog.getByLabel('Close', { exact: true }).click();
  await menu.click();
  await dialog.getByText('Open project').click();
  await dialog.getByText('Hosted').click();
  await expect(page.locator('h1')).toHaveText('Hosted');
});

test('hosted demos preview preset inputs and offer a copyable local command', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-write', 'clipboard-read']);
  await page.goto('/demo');
  await page.getByRole('link', { name: 'Open demo playground' }).click();
  const picker = page.getByLabel('Preset', { exact: true });
  await expect(picker).toHaveValue('trustless-work-escrow');
  await expect(page.locator('.preset-results')).toContainText('975 USDC');
  await page.getByLabel('Escrow amount').fill('200');
  await expect(page.locator('.preset-results')).toContainText('195 USDC');
  await picker.selectOption('reflector-oracle');
  await page.reload();
  await expect(picker).toHaveValue('reflector-oracle');
  await expect(page.locator('.preset-results b')).toHaveText(['Ineligible', 'Eligible', 'Ineligible']);
  await page.getByLabel('BTC price drop').fill('5');
  await expect(page.locator('.preset-results b')).toHaveText(['Eligible', 'Eligible', 'Ineligible']);
  await page.getByText('Review 8 planned calls').click();
  await expect(page.locator('.preset-steps li')).toHaveCount(8);
  for (const path of ['/sandbox/playground', '/demo/playground', '/demo/playground?preset=add-sum']) {
    await page.goto(path);
    await page.getByRole('button', { name: 'Copy command' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('npm run dev:playground');
    await expect(page.locator('a[href*="127.0.0.1"]')).toHaveCount(0);
  }
  await page.goto('/demo/playground/stage1');
  await expect(page.getByText('Preview the isolation checks below.')).toBeVisible();
});
