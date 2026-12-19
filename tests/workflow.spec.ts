import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';

test('a bundled example can be drafted and bookmarked before starting a worker', async ({
  page,
  context,
}) => {
  const server = 'http://127.0.0.1:5192';
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(server + '/sandbox');
  await page.locator('header .menu').click();
  await page.getByRole('dialog').getByText('New project').click();
  await page.getByLabel('Project name').fill('Offline draft');
  await button('Create project').click();
  await expect(page.locator('h1')).toHaveText('Offline draft');
  await button('Playground').click();
  await button('Copy view link').click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain(server + '/sandbox/playground?project=');
  const other = await context.newPage();
  await other.goto(link);
  await expect(other.getByRole('button', { name: 'Load bundled example' })).toBeVisible();
  await other.close();
  await button('Load bundled example').click();
  await expect(page.getByText('SCENARIO EDITOR')).toBeVisible();
  const steps = button('Duplicate');
  await button('+ Advance ledger').click();
  await page.getByLabel('Ledgers to close').fill('2');
  await page.getByLabel('Total seconds to advance').fill('12');
  await button('Save ledger step').click();
  await expect(page.getByText(/Advance 2 ledgers/)).toBeVisible();
  const count = await steps.count();
  expect(count).toBeGreaterThan(2);
  await button('Save scenario').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button('Export scenario JSON').click(),
  ]);
  const path = await download.path();
  const file = JSON.parse(await readFile(path, 'utf8'));
  expect(file.playground.contracts).toHaveLength(2);
  expect(file.playground.reports).toEqual([]);
  expect(file.files).toBeUndefined();
  const result = await promisify(execFile)(process.execPath, ['dist/cli/main.js', 'run', path, '--check']);
  expect(JSON.parse(result.stdout)).toMatchObject({ state: 'validated', steps: count });
  if (process.env.SOROBOX_LIVE_WORKER === '1') {
    test.setTimeout(90000);
    const live = await promisify(execFile)(process.execPath, ['dist/cli/main.js', 'run', path]);
    const report = JSON.parse(live.stdout);
    expect(report).toMatchObject({ state: 'passed', cleanup: 'Complete' });
    expect(report.steps).toHaveLength(count);
  }
  await steps.first().click();
  await expect(steps).toHaveCount(count + 1);
  const project = await page.evaluate(() => history.state.sandbox.project);
  const state = await (
    await page.request.get(server + '/api/playground/lab', { headers: { 'X-SoroBox-Project': project } })
  ).json();
  expect(state.live).toEqual([]);
  await page.goto(server + '/sandbox/scenarios?project=' + project);
  const remove = page.locator('.resource-line button[title^="Delete scenario"]');
  await remove.first().click();
  await button('Delete scenario').click();
  await expect(remove).toHaveCount(0);
  const saved = await (
    await page.request.get(server + '/api/playground/lab', { headers: { 'X-SoroBox-Project': project } })
  ).json();
  expect(saved.scenarios).toEqual([]);
});
