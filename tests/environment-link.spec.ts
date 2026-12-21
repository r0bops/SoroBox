import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';

test('an uploaded contract joins a Reflector recipe and the complete plan restores in a second project', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  const origin = 'http://127.0.0.1:5192';
  await page.goto(origin + '/sandbox');
  const modal = page.getByRole('dialog');
  const menu = page.locator('header .menu');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const label = (name: string) => modal.getByLabel(name, { exact: true });
  await menu.click();
  await modal.getByText('New project', { exact: true }).click();
  await label('Project name').fill('Custom feed');
  await button('Create project').click();
  await expect(page.locator('h1')).toHaveText('Custom feed');
  await button('Integrations').click();
  const card = page.getByRole('article', { name: 'Reflector' });
  await card.getByRole('button', { name: 'Install collection' }).click();
  await button('Connect my contract').click();
  await modal.getByText('Upload local WASM').click();
  await label('Local contract').setInputFiles(resolve('contracts/wasm/sorobox_lifetimes.wasm'));
  await button('Save WASM to project').click();
  await expect(label('Project WASM').locator('option:checked')).toContainText('lifetimes.wasm');
  await button('Add to plan').click();
  await label('Add to startup').selectOption('call');
  await label('Deployment').selectOption('Consumer');
  await label('Startup function').selectOption('eligible');
  await label('oracle source').selectOption('contract:Oracle');
  await label('i128').fill('1');
  await label('u64').fill('300');
  await button('Add to plan').click();
  await expect(modal).toContainText('Consumer.eligible');
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(2);
    await modal.evaluate((e) => (e.scrollTop = 0));
    if (process.env.SOROBOX_SCREENSHOTS)
      await page.screenshot({ path: '.cache/combined/recipe-' + width + '.png' });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await button('Save startup plan').click();
  await expect(button('Draft from startup')).toBeVisible();
  await menu.click();
  await modal.getByText('Export project').click();
  const pending = page.waitForEvent('download');
  await modal.getByText('Download project').click();
  const file = await (await pending).path();
  await page.keyboard.press('Escape');
  await menu.click();
  await modal.getByText('Import project').click();
  await label('Project file').setInputFiles(file);
  await expect(modal).toHaveAccessibleName('Review project');
  await label('Project name').fill('Restored feed');
  await button('Restore as new project').click();
  await expect(page.locator('h1')).toHaveText('Restored feed', { timeout: 15000 });
  await button('Environments').click();
  await button('Draft from startup').click();
  await expect(page.getByText('SCENARIO EDITOR')).toBeVisible();
  const project = await page.evaluate(() => history.state.sandbox.project);
  const state = await (
    await page.request.get(origin + '/api/playground/lab', { headers: { 'X-SoroBox-Project': project } })
  ).json();
  expect(state.scenarios[0].setup.deployments.map((d: { alias: string }) => d.alias)).toEqual([
    'Oracle',
    'Consumer',
    'MyContract',
  ]);
  expect(state.scenarios[0].steps[1].args[0]).toEqual({ deploymentRef: 'Oracle' });
  expect(state.scenarios[0].setup.environment.recipe).toBeUndefined();
  expect(state.scenarios[0].metadata.oracleSource.ledger).toBe(6147617);
  expect(state.environments[0].recipe.initialSteps).toHaveLength(2);
  expect(state.live).toHaveLength(0);
  await button('+ Advance ledger').click();
  await label('Clock mode').selectOption('absolute');
  await label('Target ledger').fill('6543210');
  await label('Target Unix time').fill('1800000000');
  await button('Save ledger step').click();
  await expect(page.getByText(/Advance to ledger 6543210/)).toBeVisible();
  await button('Edit').last().click();
  await expect(label('Clock mode')).toHaveValue('absolute');
  await expect(label('Target Unix time')).toHaveValue('1800000000');
  await button('Save ledger step').click();
  await button('Save revision').click();
  await expect(page.getByText(/Advance to ledger 6543210/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('cold workspace module failure retries once and then offers manual recovery', async ({ page }) => {
  let requests = 0;
  await page.route('**/workspace.ts', (route) => {
    requests++;
    return route.abort();
  });
  await page.goto('http://127.0.0.1:5192/sandbox');
  await expect(page.getByRole('alert')).toContainText('Couldn’t load this page');
  expect(requests).toBe(2);
  await page.unroute('**/workspace.ts');
  await page.getByRole('link', { name: 'Try again' }).click();
  await expect(page.locator('header .menu')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('sorobox.page-load-retry'))).toBeNull();
});
