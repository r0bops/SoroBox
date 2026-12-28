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
  await page.goto('/sandbox');
  await expect(page.getByRole('heading', { name: 'Local workspace' })).toBeVisible();
  await expect(page.locator('.summary small')).toHaveText(Array(7).fill('0'));
  await expect(page.locator('.summary button')).toHaveText(['New project', 'Open project']);
  await expect(page.getByRole('group', { name: 'Workspace tools' }).getByRole('button')).toHaveCount(9);
  await expect(page.locator('.steps strong')).toHaveText(['01', '02', '03']);
  await expect(page.locator('main')).not.toContainText('Previous project');
  await expect(page.locator('footer')).toContainText('No active runtime');
  await page.getByRole('button', { name: 'Local workspace' }).click();
  await page.getByRole('dialog').getByText('Desktop').click();
  await expect(page.locator('main.desktop .summary small')).toHaveText(Array(7).fill('0'));
  for (const section of [
    'Contracts',
    'Environments',
    'Actors & variables',
    'Integrations',
    'Scenarios',
    'Run history',
  ]) {
    const name = section === 'Run history' ? 'Recent runs' : section;
    await page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name: section, exact: true })).toBeVisible();
    if (section === 'Integrations')
      await expect(page.getByText(/Integration collections require the local Playground/)).toBeVisible();
    else await expect(page.locator('.listing.empty')).toBeVisible();
  }
  expect(requests.some((url) => url.includes('screens') || url.includes('checkpoint'))).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('sorobox.workspace'))).toBe('Previous project');
});

test('saved configuration and user-created runs persist independently of the other layout', async ({
  page,
}) => {
  await page.goto('/sandbox');
  const dialog = page.getByRole('dialog');
  await page.getByText('Add environment', { exact: true }).click();
  await dialog.getByLabel('Name').fill('Local sandbox');
  await dialog.getByLabel('Description').fill('Integration tests');
  await dialog.getByText('Save', { exact: true }).click();
  await expect(page.locator('.record')).toContainText('Local sandbox');
  await page.getByRole('navigation').getByRole('button', { name: 'Scenarios', exact: true }).click();
  await page.getByRole('region', { name: 'Local tools' }).getByText('New calculation').click();
  await expect(dialog).toHaveAccessibleName('New browser calculation');
  await expect(page.locator('.listing.empty > i')).toHaveCount(0);
  await dialog.getByRole('textbox').fill('First calculation');
  await dialog.getByText('Save', { exact: true }).click();
  await dialog.getByText('Add step').click();
  await dialog.getByText('statebox.get').click();
  await dialog.getByText('Run calculation').click();
  await expect(dialog).toContainText('statebox.get() → u64 0');
  await dialog.getByText('Run history').click();
  await expect(page.locator('.record')).toContainText('First calculation');
  const nav = page.getByRole('navigation');
  await nav.getByRole('button', { name: 'Expand recent runs' }).click();
  await nav.getByRole('button', { name: 'First calculation · Local' }).click();
  await expect(dialog).toContainText('statebox.get() → u64 0');
  await page.reload();
  await page.getByRole('navigation').getByRole('button', { name: 'Overview' }).click();
  await expect(page.locator('.summary small')).toHaveText(['0', '1', '0', '0', '1', '1', '0']);
});
