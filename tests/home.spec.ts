import { expect, test } from '@playwright/test';

test('the home page explains the sandbox without loading workspace data', async ({ page }) => {
  const api: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) api.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Test Soroban');
  await page.getByRole('link', { name: 'How it works' }).click();
  await page.getByRole('button', { name: /Preview a change/ }).click();
  await expect(page.locator('#example-output')).toContainText('Simulate add(5) → 5');
  await page.getByRole('button', { name: /Apply and verify/ }).click();
  await expect(page.locator('#example-output')).toContainText('Assert get() == 5 → passed');
  await page.getByText('Can a test move real funds?').click();
  await expect(page.locator('details[open] p')).toBeVisible();
  expect(api).toEqual([]);
  await page.getByRole('switch').click();
  await page.locator('.hero').getByRole('link', { name: 'Open sandbox' }).click();
  await expect(page).toHaveURL('/sandbox');
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Contracts', exact: true }).first().click();
  await expect(page).toHaveURL('/sandbox#/new/contracts');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contracts');
  await page.getByRole('link', { name: 'SoroBox home' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
});

test('old workspace bookmarks retain layout, query and destination', async ({ page }) => {
  await page.goto('/?from=bookmark#/desktop/stage1');
  await expect(page).toHaveURL('/sandbox?from=bookmark#/desktop/stage1');
  await expect(page.locator('.desktop h1')).toContainText('Stage 1');
  await page.goto('/sandbox/#/new/contracts');
  await expect(page).toHaveURL('/sandbox#/new/contracts');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contracts');
});

test('mobile navigation links to the walkthrough and opens the local playground workspace', async ({
  page,
}) => {
  const origin = 'http://127.0.0.1:5192';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/');
  const menu = page.getByRole('button', { name: 'Menu' });
  await menu.click();
  await page.getByRole('link', { name: 'How it works' }).click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#workflow')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.locator('.hero').getByRole('link', { name: 'Open sandbox' }).click();
  await expect(page).toHaveURL(origin + '/sandbox');
  await expect(page.locator('footer')).toContainText('Private playground');
});
