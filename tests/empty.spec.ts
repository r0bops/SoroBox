import { expect, test } from '@playwright/test';

test('first run starts with zero records even on an origin previously used by the prototype', async ({
  page,
}) => {
  await page.addInitScript(() => {
    for (const key of ['metadata', 'previews', 'scenarios', 'entries']) {
      localStorage.setItem('sorobox.' + key, JSON.stringify([{ name: 'Previous project' }]));
    }
    localStorage.setItem('sorobox.workspace', 'Previous project');
  });
  const requests: string[] = [];
  page.on('request', (req) => requests.push(req.url()));
  await page.goto('/#/new/overview');
  await expect(page.getByRole('heading', { name: 'Untitled workspace' })).toBeVisible();
  await expect(page.locator('.summary small')).toHaveText(Array(6).fill('0'));
  await expect(page.locator('main')).not.toContainText('Previous project');
  await expect(page.locator('footer')).toContainText('No active runtime');
  await page.getByRole('button', { name: 'Untitled workspace' }).click();
  await page.getByRole('dialog').getByText('Desktop').click();
  await expect(page.locator('main.desktop .summary small')).toHaveText(Array(6).fill('0'));
  for (const section of [
    'Contracts',
    'Environments',
    'Actors & variables',
    'Integrations',
    'Scenarios',
    'Run history',
  ]) {
    await page.getByRole('navigation').getByRole('button', { name: section }).click();
    await expect(page.getByRole('heading', { name: section, exact: true })).toBeVisible();
    await expect(page.locator('.listing.empty')).toBeVisible();
  }
  expect(requests.some((url) => url.includes('screens') || url.includes('checkpoint'))).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('sorobox.workspace'))).toBe('Previous project');
});

test('saved configuration and user-created runs persist independently of the other layout', async ({
  page,
}) => {
  await page.goto('/#/new/overview');
  const dialog = page.getByRole('dialog');
  await page.getByText('Add environment', { exact: true }).click();
  await dialog.getByLabel('Name').fill('Local sandbox');
  await dialog.getByLabel('Description').fill('Integration tests');
  await dialog.getByText('Save', { exact: true }).click();
  await expect(page.locator('.record')).toContainText('Local sandbox');
  await page.getByRole('navigation').getByRole('button', { name: 'Scenarios' }).click();
  await page.locator('.listing').getByText('New scenario').click();
  await dialog.getByRole('textbox').fill('First calculation');
  await dialog.getByText('Save', { exact: true }).click();
  await dialog.getByText('Add step').click();
  await dialog.getByText('statebox.get').click();
  await dialog.getByText('Run scenario').click();
  await expect(dialog).toContainText('statebox.get() → u64 0');
  await dialog.getByText('Run history').click();
  await expect(page.locator('.record')).toContainText('First calculation');
  await page.reload();
  await page.getByRole('navigation').getByRole('button', { name: 'Overview' }).click();
  await expect(page.locator('.summary small')).toHaveText(['0', '1', '0', '0', '1', '1']);
});
