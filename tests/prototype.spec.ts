import { test, expect, type Page } from '@playwright/test';

function controls(page: Page) {
  const dialog = page.getByRole('dialog');
  const click = (text: string) => dialog.getByRole('button', { name: new RegExp('^' + text, 'i') }).click();
  const pageAction = (text: string) =>
    page.locator('.content').getByText(text, { exact: true }).first().click();
  return { dialog, click, pageAction };
}

test('the design map covers each screen once and opens the requested layout', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-layer="Scenario sequence"]')).toBeVisible();
  await page.keyboard.press('Shift+d');
  const map = page.getByRole('dialog');
  await expect(map.locator('article button')).toHaveCount(70);
  const names = await map.locator('article button').allTextContents();
  expect(new Set(names).size).toBe(70);
  await map.getByRole('button', { name: 'Desktop · Overview' }).click();
  await expect(page.locator('main.desktop')).toBeVisible();
});

test('worker selection, deployment, stop, blocked write and restart', async ({ page }) => {
  const { dialog, click, pageAction } = controls(page);
  await page.goto('/#/workbench/21');
  await pageAction('Start private environment');
  await click('Private sandbox B');
  await click('Start runtime');
  await expect(page.locator('.content')).toContainText('demo-b-1');
  await page.goto('/#/workbench/18');
  await pageAction('Apply · Deploy to environment');
  await expect(dialog).toContainText('Private sandbox B');
  await click('Apply mock deployment');
  await expect(dialog).toContainText('demo-contract-');
  await click('View deployments');
  await click('Private sandbox B');
  await pageAction('Stop runtime');
  await click('Stop runtime');
  await expect(page.locator('.content')).toContainText('Start runtime');
  await page.goto('/#/workbench/18');
  await pageAction('Apply · Deploy to environment');
  await expect(dialog).toContainText('Runtime stopped');
  await click('Start runtime');
  await click('Start runtime');
  await expect(page.locator('.content')).toContainText('demo-b-2');
});

for (const [layout, id, outcome] of [
  ['workbench', 15, 'Confirm release'],
  ['desktop', 13, 'Show failed release'],
] as const) {
  test(
    layout + ' escrow can resolve a pending mock after reload without sending requests',
    async ({ page }) => {
      const { dialog, click, pageAction } = controls(page);
      const writes: string[] = [];
      page.on('request', (req) => {
        if (req.method() !== 'GET' || new URL(req.url()).hostname !== '127.0.0.1') writes.push(req.url());
      });
      await page.goto('/#/' + layout + '/' + id);
      await pageAction('Submit to testnet');
      await click('Configure signer');
      await click('Demo wallet');
      await click('Submit mock transaction');
      await expect(dialog).toContainText('Pending');
      const ref = (await dialog.innerText()).match(/mock-[a-f0-9]{8}/)![0];
      await page.reload();
      await pageAction('Submit to testnet');
      await expect(dialog).toContainText(ref);
      await click(outcome);
      await expect(dialog).toContainText(outcome === 'Confirm release' ? 'Confirmed' : 'Rejected');
      await click('Run history');
      await expect(page.locator('.local-row')).toHaveCount(1);
      await page.locator('.local-row').click();
      await expect(dialog).toContainText(ref);
      expect(writes).toEqual([]);
    },
  );
}

test('walkthrough reset clears only mock activity', async ({ page }) => {
  const { dialog, click, pageAction } = controls(page);
  await page.goto('/#/desktop/12');
  await pageAction('Capture observation');
  await click('Save sample observation');
  await click('Run history');
  await expect(page.locator('.local-row')).toContainText('Capture BTC');
  await page.keyboard.press('Shift+d');
  await click('Restart walkthrough');
  await click('Restart walkthrough');
  await expect(page.locator('main')).toHaveAttribute('data-page', '1');
  await page.goto('/#/desktop/22');
  await expect(page.locator('.local-row')).toHaveCount(0);
  await expect(page.locator('.content')).toContainText('#26');
});

test('run filters compose and can recover from an empty result', async ({ page }) => {
  const { click } = controls(page);
  await page.goto('/#/workbench/11');
  await page.getByRole('button', { name: 'Status', exact: true }).click();
  await click('Pending');
  await expect(page.locator('.content')).toContainText('1 run');
  await page.getByRole('button', { name: 'Environment', exact: true }).click();
  await click('Private sandbox');
  await page.getByText('No matching runs. Clear filters').click();
  await expect(page.getByText('8 runs', { exact: true })).toBeVisible();
});

test('edited mock inputs propagate to review and preserve saved runs', async ({ page }) => {
  const { dialog, click, pageAction } = controls(page);
  await page.goto('/#/workbench/24');
  await pageAction('Edit variable');
  await dialog.getByRole('textbox').fill('8500');
  await click('Save');
  await page.goto('/#/workbench/32');
  await expect(page.getByText('8500', { exact: true })).toBeVisible();
  await pageAction('Run in fresh environment');
  await expect(dialog).toContainText('8500 bps');
  await click('View sample trace');
  await expect(page.locator('.content')).toContainText('u32 9000');
});

test('new and populated workspaces stay isolated on the same origin', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Protocol Lab', exact: true }).click();
  await page.getByRole('button', { name: /Open empty workspace/ }).click();
  await expect(page.locator('.summary small')).toHaveText(Array(6).fill('0'));
  await page.getByText('Add environment', { exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('My private configuration');
  await dialog.getByLabel('Description').fill('Browser test');
  await dialog.getByText('Save', { exact: true }).click();
  await expect(page.locator('.record')).toContainText('My private configuration');
  await page.goto('/#/workbench/21');
  await expect(page.locator('main.workbench .content')).toContainText('Private sandbox A');
  await expect(page.locator('main')).not.toContainText('My private configuration');
  await page.goto('/#/new/environments');
  await expect(page.locator('.record')).toContainText('My private configuration');
  await expect(page.locator('main')).not.toContainText('Private sandbox A');
});

test('changing theme keeps edits and applies across the prototype and empty workspace', async ({ page }) => {
  await page.setViewportSize({width: 375, height: 812});
  await page.goto('/#/workbench/1');
  const toggle = page.getByRole('switch', {name: 'Dark mode'});
  const slider = page.getByRole('slider');
  await slider.press('End');
  const value = await slider.inputValue();
  await expect(toggle).toBeInViewport();
  await toggle.click();
  await expect(slider).toHaveValue(value);
  await expect(page.locator('.brand-mark')).toHaveAttribute('src', /sorobox-light\.png$/);
  await page.goto('/#/desktop/1');
  await expect(page.locator('.desktop-header .theme-switch')).toBeInViewport();
  await toggle.click();
  await page.reload();
  await expect(toggle).toBeChecked();
  await expect(page.locator('.brand-mark')).toHaveAttribute('src', /sorobox-dark\.png$/);
  await toggle.click();
  await page.goto('/#/new/overview');
  await expect(page.locator('.workspace .theme-switch')).not.toBeChecked();
  await expect(page.locator('.workspace .brand-mark')).toHaveAttribute('src', /sorobox-light\.png$/);
});
