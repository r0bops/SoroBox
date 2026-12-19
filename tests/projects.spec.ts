import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function projects(page: Page) {
  await page.locator('header .menu').click();
  return page.getByRole('dialog');
}

test('local project files move browser records to a separate workspace and survive reopening', async ({
  page,
  browser,
}) => {
  await page.goto('/sandbox');
  await page.getByText('Add environment', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Market');
  await dialog.getByLabel('Description').fill('Test network');
  await dialog.getByText('Save', { exact: true }).click();
  await expect(page.locator('.record')).toContainText('Market');
  await (await projects(page)).getByText('Export project').click();
  await dialog.getByLabel('Project name').fill('Payments');
  const download = page.waitForEvent('download');
  await dialog.getByText('Download project').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Payments.sorobox.json');
  const path = await file.path();
  const bundle = JSON.parse(await readFile(path, 'utf8'));
  expect(bundle.playground).toBeUndefined();
  expect(bundle.local.entries[0].name).toBe('Market');

  const other = await browser.newPage();
  try {
    await other.goto(new URL('/sandbox', page.url()).href);
    const modal = await projects(other);
    await modal.getByText('Import project').click();
    await modal.getByLabel('Project file').setInputFiles(path);
    await modal.getByText('Restore as new project').click();
    await expect(other).toHaveURL(/\/sandbox$/);
    await expect(other.locator('h1')).toHaveText('Payments');
    await other.reload();
    await expect(other.locator('.summary small')).toHaveText(['0', '1', '0', '0', '0', '0', '0']);
    await (await projects(other)).getByText('New project').click();
    await modal.getByLabel('Project name').fill('Separate');
    await modal.getByText('Create project').click();
    await expect(other.locator('h1')).toHaveText('Separate');
    await expect(other.locator('.summary small')).toHaveText(Array(7).fill('0'));
    await other.goBack();
    await expect(other.locator('h1')).toHaveText('Payments');
    await other.goForward();
    await expect(other.locator('h1')).toHaveText('Separate');
    await expect(other).toHaveURL(/\/sandbox$/);
    await (await projects(other)).getByText('Open project').click();
    await modal.getByText('Payments').click();
    await expect(other.locator('h1')).toHaveText('Payments');
    await other.getByRole('navigation').getByRole('button', { name: 'Environments', exact: true }).click();
    await expect(other.locator('.record')).toContainText('Market');
    await (await projects(other)).getByText('Import project').click();
    await modal.getByLabel('Project file').setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"version":77}'),
    });
    await expect(modal.getByRole('alert')).toContainText('version 1');
    await expect(other.locator('.record')).toContainText('Market');
  } finally {
    await other.close();
  }
});
