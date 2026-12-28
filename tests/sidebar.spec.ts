import { expect, test } from '@playwright/test';

test('one sidebar keeps the same destinations in both layouts and remembers the rail', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Workspace' });
  const toggle = page.locator('#sidebar-toggle');
  const destinations = nav.locator('.destination');
  await page.goto('/sandbox');
  await expect(nav).toHaveCount(1);
  await expect(page.locator('.explorer')).toHaveCount(0);
  await expect(destinations.locator('span')).toHaveText([
    'Overview',
    'Playground',
    'Failed TX → Proven Fix',
    'Contracts',
    'Files',
    'Environments',
    'Actors & variables',
    'Integrations',
    'Scenarios',
    'Test suites',
    'Recent runs',
    'Inspector',
    'Snapshots',
    'Comparisons',
    'Documentation',
    'Help',
    'Settings',
  ]);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByText('Stage 1')).toHaveCount(0);
  // The header is rendered before the routed workspace finishes mounting.
  await expect(page.locator('.center')).toBeVisible();
  const width = (await page.locator('.center').boundingBox())!.width;
  await toggle.click();
  await expect(nav.locator('.disclosure:visible')).toHaveCount(0);
  await expect(destinations.locator('span:visible')).toHaveCount(0);
  await expect(destinations.locator('i:visible')).toHaveCount(17);
  expect((await page.locator('.center').boundingBox())!.width).toBeGreaterThan(width + 150);
  await nav.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Local workspace' }).click();
  await page.getByRole('dialog').getByText('Desktop').click();
  await expect(page.locator('.desktop .sidebar')).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.press('Enter');
  await expect(nav.locator('.disclosure:visible')).toHaveCount(7);
  await nav.getByRole('button', { name: 'Help', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Help & shortcuts');
});

test('expanding a saved group preserves the current page and restores access after collapsing', async ({
  page,
}) => {
  await page.goto('/sandbox');
  const nav = page.getByRole('navigation');
  await page.getByText('Add environment', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Sandbox A');
  await dialog.getByLabel('Description').fill('Local test environment');
  await dialog.getByText('Save', { exact: true }).click();
  await expect(page.locator('.record')).toContainText('Sandbox A');
  await nav.getByRole('button', { name: 'Overview' }).click();
  await nav.getByRole('button', { name: 'Expand environments' }).press('Space');
  await expect(page).toHaveURL('/sandbox');
  const saved = nav.getByRole('button', { name: 'Sandbox A' });
  await expect(saved).toBeVisible();
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(saved).toBeHidden();
  await nav.getByRole('button', { name: 'Contracts', exact: true }).click();
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await saved.click();
  await expect(dialog).toContainText('Local test environment');
  await dialog.getByLabel('Close').click();
  await nav.getByRole('button', { name: 'Collapse environments' }).click();
  await expect(saved).toBeHidden();
});

test('mobile sidebar overlays the workspace and dismisses on selection, escape and outside click', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 780 });
  await page.goto('/sandbox');
  const toggle = page.locator('#sidebar-toggle');
  const nav = page.getByRole('navigation');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  // The header is rendered before the routed workspace finishes mounting.
  await expect(page.locator('.center')).toBeVisible();
  const width = (await page.locator('.center').boundingBox())!.width;
  await toggle.click();
  await expect(nav.getByText('Contracts', { exact: true })).toBeVisible();
  await expect(page.locator('.center')).toHaveJSProperty('inert', true);
  expect((await page.locator('.center').boundingBox())!.width).toBe(width);
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.mouse.click(356, 260);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await nav.getByRole('button', { name: 'Recent runs', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Run history');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.center')).toHaveJSProperty('inert', false);
  await page.setViewportSize({ width: 1220, height: 800 });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
});
