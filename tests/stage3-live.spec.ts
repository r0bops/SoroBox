import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// Explicit worker-enabled browser target. Run with:
// SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host npx playwright test tests/stage3-live.spec.ts
test.skip(
  process.env.SOROBOX_LIVE_WORKER !== '1',
  'Set SOROBOX_LIVE_WORKER=1 to run the real private-worker browser flow.',
);

const playground = 'http://127.0.0.1:5192';
const add01a = resolve(
  'artifacts/testing-rounds/01-Stellar-arithmetic/01a-RUN-rs-soroban-env-example_add_i32.wasm',
);
const sum01d = resolve(
  'artifacts/testing-rounds/01-Stellar-arithmetic/01d-BLOCKED-rs-soroban-env-example_sum_i32.wasm',
);

async function upload(page: Page, path: string) {
  await page.goto(`${playground}/demo/playground/contracts`);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Upload WASM' }).click(),
  ]);
  await chooser.setFiles(path);
  await expect(page.getByRole('dialog')).toContainText('Save compiled WASM?');
  await page.getByRole('dialog').getByRole('button', { name: 'Save artifact' }).click();
  await expect(page.getByRole('dialog')).toContainText('Ready for deployment', { timeout: 15000 });
  await page.getByRole('dialog').locator('.window-bar').getByLabel('Close', { exact: true }).click();
}

async function chooseSource(scope: ReturnType<Page['locator']>, label: string, value: string) {
  const source = scope.getByLabel(label + ' source', { exact: true });
  await source.selectOption({ label: value });
}

// Other specs may already have authored personal records on the isolated
// Playwright server. A demo must leave every one of those records unchanged.
async function personalRecords(request: APIRequestContext) {
  const { history, environments, scenarios, live } = await (await request.get(playground + '/api/playground/lab')).json();
  const { artifacts } = await (await request.get(playground + '/api/playground/artifacts')).json();
  expect(live).toEqual([]);
  expect(Array.isArray(artifacts)).toBe(true);
  return { history, environments, scenarios, artifacts };
}

let before: Awaited<ReturnType<typeof personalRecords>>;
test.beforeEach(async ({ request }) => {
  before = await personalRecords(request);
});

test.afterEach(async ({ request }) => {
  const url = playground + '/api/playground/lab';
  const headers = { 'X-SoroBox-Project': 'demo' };
  const state = async () => (await request.get(url, { headers })).json();
  const { csrf, live } = await state();
  for (const run of live) {
    await request.post(url, {
      headers: { ...headers, Origin: playground, 'X-SoroBox-Session': csrf },
      data: { action: 'stop', id: run.id, requestId: crypto.randomUUID() },
    });
  }
  await expect.poll(async () => (await state()).live.length, { timeout: 60000 }).toBe(0);
  for (const { id } of (await state()).history) {
    const { run } = await (await request.get(url + '/' + id, { headers })).json();
    expect(run.cleanup).toBe('Complete');
    const filters = ['--filter', 'label=sorobox.session=' + id, '-q'];
    for (const args of [
      ['ps', '-a'],
      ['network', 'ls'],
    ]) {
      expect(execFileSync('docker', [...args, ...filters], { encoding: 'utf8' }).trim()).toBe('');
    }
    expect(existsSync(resolve(tmpdir(), 'sorobox-reads-' + id, 'rpc.sock'))).toBe(false);
  }
  expect(await personalRecords(request)).toEqual(before);
});

test('real browser Add + Sum: deploy, simulate, transfer a project and replay on a fresh worker', async ({
  page,
  browser,
}) => {
  test.setTimeout(180000);
  await upload(page, add01a);
  await upload(page, sum01d);

  await page.goto(`${playground}/demo/playground`);
  await page.getByRole('button', { name: 'New environment', exact: true }).click();
  const envDialog = page.getByRole('dialog');
  await envDialog.getByLabel('Environment name').fill('Add Sum Live');
  await envDialog.getByRole('button', { name: 'Save environment' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Configure the two-deployment plan.
  const lab = page.locator('.center');
  await lab.getByLabel('Deployment alias 1').fill('Add');
  await lab
    .getByLabel('Deployment contract 1')
    .selectOption('art_52dba9650d2a2e5263758525478fe413b92dff00179ba740ca7f7195208f0a9c');
  await lab
    .getByLabel('Contract to add')
    .selectOption('art_32f5489080ab3a52f47ccacf25a751a3b287efd2ab653fa9da7a368e08ecbc4d');
  await lab.getByRole('button', { name: '+ Add deployment' }).click();
  await lab.getByLabel('Deployment alias 2').fill('Sum');

  await lab.getByRole('button', { name: 'Start worker' }).click();
  await expect(page.getByRole('heading', { name: 'Review deployment' })).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Deploy privately' }).click();
  await expect(lab.locator('.bench-editor')).toBeVisible({ timeout: 60000 });
  await lab.getByRole('button', { name: 'Runtime', exact: true }).click();
  await expect(page.getByText(/Private deployments/)).toBeVisible({ timeout: 60000 });
  await expect(lab.locator('.lab-deployment')).toHaveCount(2, { timeout: 60000 });
  const deployments = await lab.locator('.lab-deployment').allTextContents();
  expect(deployments.join('\n')).toContain('Add · C');
  expect(deployments.join('\n')).toContain('Sum · C');
  const contracts = deployments.map((text) => /C[A-Z0-9]{55}/.exec(text)?.[0]).filter(Boolean);
  expect(new Set(contracts).size).toBe(2);
  expect(deployments.join('\n')).toContain('Upload receipt');
  expect(deployments.join('\n')).toContain('Deploy receipt');

  await lab.getByRole('button', { name: 'Console', exact: true }).click();
  // A new draft can reuse this worker's setup without interrupting the session.
  const draftPage = await page.context().newPage();
  try {
    await draftPage.goto(playground + '/demo/playground/scenarios');
    await draftPage.getByRole('button', { name: 'New private scenario' }).click();
    await draftPage
      .getByRole('dialog')
      .getByRole('button', { name: /Add Sum Live/ })
      .click();
    await expect(draftPage.getByText('SCENARIO EDITOR')).toBeVisible();
    await expect(draftPage.getByLabel('Scenario name')).toHaveValue('');
  } finally {
    await draftPage.close();
  }

  // Call Sum with the Add deployment reference and typed vectors.
  await lab.getByLabel('Contract', { exact: true }).selectOption('Sum');
  await lab.getByLabel('Function', { exact: true }).selectOption('sum');
  const call = lab.locator('.bench-editor');
  await chooseSource(call, 'add', 'Contract · Add');
  async function setVector(values: number[]) {
    const form = call.locator('.lab-argument').filter({ hasText: 'ints' });
    // Remove existing items (the list re-renders after each removal).
    while ((await form.getByRole('button', { name: 'Remove' }).count()) > 0) {
      await form.getByRole('button', { name: 'Remove' }).first().click();
    }
    for (const value of values) {
      await form.getByRole('button', { name: '+ Add item' }).click();
    }
    const inputs = form.locator('input[aria-label="i32"]');
    await expect(inputs).toHaveCount(values.length);
    for (let i = 0; i < values.length; i += 1) await inputs.nth(i).fill(String(values[i]));
  }
  await setVector([1, -2, 3]);
  await call.getByRole('button', { name: 'Simulate' }).click();
  await expect(lab.locator('.lab-value')).toContainText('2', { timeout: 60000 });
  await expect(lab.locator('.lab-value')).not.toContainText('Applied privately');

  const apply = call.getByRole('button', { name: 'Apply privately' });
  await expect(apply).toBeEnabled();
  await call.getByRole('button', { name: 'Remove' }).first().click();
  await expect(apply).toBeDisabled();
  await setVector([]);
  await call.getByRole('button', { name: 'Simulate' }).click();
  await expect(lab.locator('.lab-value')).toContainText('0', { timeout: 60000 });

  await expect(apply).toBeEnabled();
  await lab.getByLabel('Contract', { exact: true }).selectOption('Add');
  await expect(apply).toBeDisabled();
  await lab.getByLabel('Contract', { exact: true }).selectOption('Sum');
  await chooseSource(call, 'add', 'Contract · Add');
  await setVector([-7, 2]);
  // Exercise the JSON view and preserve the same typed value when switching back to the form.
  const form = call.locator('.lab-argument').filter({ hasText: 'ints' });
  await form.getByRole('button', { name: 'JSON', exact: true }).click();
  const jsonArea = form.getByLabel('ints JSON');
  await expect(jsonArea).toHaveValue(/"type": "Vec<i32>"/);
  await expect(jsonArea).toHaveValue(/"value": "-7"/);
  await form.getByRole('button', { name: 'Form', exact: true }).click();
  await call.getByRole('button', { name: 'Simulate' }).click();
  await expect(lab.locator('.lab-value')).toContainText('-5', { timeout: 60000 });

  await apply.click();
  const review = page.getByRole('dialog');
  await expect(review).toContainText('Deployment · Sum');
  await expect(review).toContainText(contracts[1]!);
  await expect(review).toContainText('-7');
  await review.getByRole('button', { name: 'Confirm private write' }).click();
  await expect(lab.getByText(/Applied privately ·/).first()).toBeVisible({ timeout: 30000 });
  await lab.getByRole('button', { name: 'Stop & clean up' }).first().click();
  await expect(page.getByText(/Cleanup complete/).first()).toBeAttached({ timeout: 30000 });

  // Load the declarative Add + Sum preset, save the three assertions and replay them on a fresh worker.
  await lab.getByRole('button', { name: '← Playground' }).click();
  await lab.getByLabel('Preset', { exact: true }).selectOption('add-sum');
  await lab.getByRole('button', { name: 'Load preset' }).click();
  await expect(page.getByText(/SCENARIO EDITOR/)).toBeVisible({ timeout: 15000 });
  const scenarioText = await page.locator('.center').textContent();
  expect(scenarioText).toContain('assert · Alice · sum');
  expect(scenarioText).toContain('@Sum');
  await page.getByRole('button', { name: 'Save scenario' }).click();
  await expect(page).toHaveURL(/\/demo\/playground\/edit\//, { timeout: 15000 });
  const savedScenarioUrl = page.url();
  await expect(page.getByRole('button', { name: 'Run all' })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Run all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run all privately' }).click();
  await expect(page.getByText(/PASSED|passed/).first()).toBeVisible({ timeout: 90000 });
  await expect(page.locator('.lab-value')).toContainText('-5', { timeout: 90000 });
  await page.getByRole('button', { name: 'Demo workspace', exact: true }).click();
  const modal = page.getByRole('dialog');
  await modal.getByText('Export project').click();
  await modal.getByLabel('Project name').fill('Arithmetic');
  const downloading = page.waitForEvent('download', { timeout: 10000 });
  await modal.getByText('Download project').click();
  const file = await downloading;
  const recipient = await browser.newPage();
  try {
    await recipient.goto(playground + '/sandbox');
    await recipient.locator('header .menu').click();
    const dialog = recipient.getByRole('dialog');
    await dialog.getByText('Import project').click();
    await dialog.getByLabel('Project file').setInputFiles(await file.path());
    await dialog.getByText('Restore as new project').click();
    await expect(recipient.locator('h1')).toHaveText('Arithmetic', { timeout: 30000 });
    await expect(recipient).toHaveURL(playground + '/sandbox');
    const id = await recipient.evaluate(() => history.state.sandbox.project);
    const importedState = async () =>
      (
        await recipient.request.get(playground + '/api/playground/lab', {
          headers: { 'X-SoroBox-Project': id },
        })
      ).json();
    const initial = await importedState();
    expect(initial.live).toHaveLength(0);
    expect(initial.history).toHaveLength(0);
    expect(initial.archives.length).toBeGreaterThanOrEqual(2);
    const nav = recipient.getByRole('navigation');
    await nav.getByRole('button', { name: 'Recent runs', exact: true }).click();
    await recipient.locator('.record').filter({ hasText: 'Imported · passed' }).first().click();
    await expect(recipient.getByText('IMPORTED REPORT · READ ONLY')).toBeVisible();
    await recipient.getByRole('button', { name: 'Review recorded calls' }).click();
    await expect(recipient.getByText('SCENARIO EDITOR')).toBeVisible();
    await expect(recipient.getByRole('button', { name: 'Save scenario' })).toBeVisible();
    expect((await importedState()).history).toHaveLength(0);
    await nav.getByRole('button', { name: 'Scenarios', exact: true }).click();
    await recipient.locator('.record').filter({ hasText: 'Add + Sum' }).click();
    await recipient.getByRole('button', { name: 'Run all', exact: true }).click();
    await dialog.getByRole('button', { name: 'Run all privately' }).click();
    await expect(recipient.locator('.lab-value')).toContainText('-5', { timeout: 90000 });
    await expect(recipient.getByText(/PASSED/)).toBeVisible({ timeout: 90000 });
    expect((await importedState()).live).toHaveLength(0);
  } finally {
    await recipient.close();
  }
  await page.reload();
  await expect(page.locator('body')).toHaveText(/Add \+ Sum/);

  // Replay again on another fresh worker with fresh deployment addresses.
  await page.goto(`${playground}/demo/playground`);
  await page.getByRole('button', { name: /Add \+ Sum · v1/ }).click();
  await page.getByRole('button', { name: 'Run all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run all privately' }).click();
  await expect(page.locator('.lab-value')).toContainText('-5', { timeout: 90000 });
  await expect(page.getByText(/PASSED/)).toBeVisible({ timeout: 90000 });

  // Edit the first assertion to a wrong expected value; the replay must fail with an explanation
  // while both the failed run and the earlier passed history remain visible.
  await page.goto(savedScenarioUrl);
  await expect(page.getByRole('button', { name: 'Run all' })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Edit' }).first().click();
  const editDialog = page.getByRole('dialog');
  const expected = editDialog.locator('.lab-argument').filter({ hasText: 'Expected · i32' });
  await expected.getByRole('button', { name: 'JSON', exact: true }).click();
  await expected.getByLabel('Expected JSON').fill(JSON.stringify({ type: 'i32', value: '999' }));
  await expected.getByRole('button', { name: 'Form', exact: true }).click();
  await editDialog.getByRole('button', { name: 'Save step' }).click();
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page).toHaveURL(/\/demo\/playground\/edit\//, { timeout: 15000 });
  await page.getByRole('button', { name: 'Run all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run all privately' }).click();
  await expect(page.locator('.lab-value.bad')).toContainText(/Assertion failed/i, { timeout: 90000 });
  await expect(page.getByText(/FAILED/).first()).toBeVisible({ timeout: 90000 });
  await lab.getByRole('button', { name: '← Playground' }).click();
  await expect(page.getByText(/Latest runs/)).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/failed/i).first()).toBeVisible();
});

for (const [id, count] of [
  ['trustless-work-escrow', 13],
  ['reflector-oracle', 8],
] as const) {
  test('real browser showcase ' + id, async ({ page }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width: 1510, height: 1400 });
    await page.goto(playground + '/demo/playground');
    const lab = page.locator('.center');
    await lab.getByLabel('Preset', { exact: true }).selectOption(id);
    await lab.getByRole('button', { name: 'Load preset' }).click();
    await expect(page.getByText(/SCENARIO EDITOR/)).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Save scenario' }).click();
    await expect(page).toHaveURL(/\/demo\/playground\/edit\//, { timeout: 15000 });
    await page.getByRole('button', { name: 'Run all' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Run all privately' }).click();
    await expect(page.getByText(/PASSED/)).toBeVisible({ timeout: 90000 });
    const result = lab.locator('.lab-card').filter({ hasText: 'SCENARIO · V' });
    await expect(result.locator('code')).toHaveCount(count);
    await expect(result.locator('.caught')).toHaveCount(count === 13 ? 2 : 0);
    if (process.env.SOROBOX_CAPTURE_DEMO === '1')
      await result.screenshot({ path: 'web/public/demo/' + id + '.png' });
  });
}

test('a personal workbench reconnects, isolates previews and compares observed reads', async ({ page }) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('requestfailed', (request) => errors.push(request.url()));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(response.url());
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const center = page.locator('.center');
  const functions = center.locator('.bench-list');
  const choose = (name: string) => functions.getByRole('button', { name, exact: true }).click();
  const inspector = center.locator('.bench-inspector');
  const consolePane = center.locator('.bench-output');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(playground + '/sandbox');
  await page.locator('header .menu').click();
  await page.getByRole('dialog').getByText('New project').click();
  await page.getByLabel('Project name').fill('Workbench checks');
  await button('Create project').click();
  await expect(page.locator('h1')).toHaveText('Workbench checks');
  await expect(page).toHaveURL(playground + '/sandbox');
  const project = await page.evaluate(() => history.state.sandbox.project);
  const headers = { 'X-SoroBox-Project': project };
  const url = playground + '/api/playground/lab';
  const state = async () => (await page.request.get(url, { headers })).json();
  try {
    await button('Playground').click();
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), button('Upload WASM').click()]);
    await picker.setFiles(resolve('artifacts/checkpoint1/sorobox_statebox.wasm'));
    await button('Save artifact').click();
    await button('Open in playground').click();
    await center.getByLabel('Filter functions').fill('get');
    await expect(functions.getByRole('button')).toHaveCount(1);
    await choose('get');
    await expect(functions.locator('code:visible')).toContainText('get()');
    await button('New environment').click();
    await page.getByLabel('Environment name').fill('Local test');
    await page.getByLabel('Verify actor signatures').check();
    await button('+ Add actor').click();
    await button('Save environment').click();
    await page.getByLabel('Deployment alias 1').fill('Statebox');
    // Simulate a lost response after the server starts the worker. The
    // client must recover by launch ID without submitting a second start.
    await page.evaluate(() => {
      const request = window.fetch.bind(window);
      window.fetch = async (input, options) => {
        const response = await request(input, options);
        if (typeof options?.body === 'string' && options.body.includes('"action":"start"') && response.ok) {
          window.fetch = request;
          await response.text();
          throw new TypeError('Lost launch response');
        }
        return response;
      };
    });
    await button('Start worker').click();
    await button('Deploy privately').click({ timeout: 60000 });
    await expect(inspector).toBeVisible({ timeout: 60000 });
    expect((await state()).live).toHaveLength(1);
    await expect(center.locator('.bench-status')).toContainText('Signed');
    const address = page.url();
    expect(address).toBe(playground + '/sandbox');
    const session = await page.evaluate(() => history.state.sandbox.path);
    expect(session).toMatch(/^playground\/run\//);
    await choose('get');
    await button('Read').click();
    await expect(inspector.locator('.bench-read code')).toHaveText('0', { timeout: 15000 });
    await center.getByRole('button', { name: 'Snapshots', exact: true }).click();
    await button('Save snapshot').click();
    await expect(button('Snapshots · 1')).toBeVisible();
    await choose('set');
    const value = center.locator('.lab-argument input:visible');
    await value.fill('17');
    await choose('get');
    await choose('set');
    await expect(value).toHaveValue('17');
    await button('Simulate').click();
    const apply = button('Apply privately');
    await expect(apply).toBeEnabled({ timeout: 15000 });
    await expect(consolePane).toContainText('Raw XDR');
    await button('Advance ledger').click();
    await page.getByLabel('Ledgers to close').fill('3');
    await page.getByLabel('Total seconds to advance').fill('3600');
    await button('Advance worker clock').click();
    await expect(center.getByText(/Advanced to ledger/)).toBeVisible({ timeout: 15000 });
    await expect(apply).toBeDisabled();
    await expect(inspector).toContainText('Read again after ledger advance');
    await button('Simulate').click();
    await expect(apply).toBeEnabled({ timeout: 15000 });
    const actor = center.getByLabel('Actor', { exact: true });
    await actor.selectOption('Bob');
    await expect(apply).toBeDisabled();
    await actor.selectOption('Alice');
    await expect(apply).toBeDisabled();
    await button('Simulate').click();
    await apply.click({ timeout: 15000 });
    await button('Confirm private write').click();
    await expect(inspector).toContainText('Read again after write', { timeout: 15000 });
    await button('Transactions').click();
    await expect(consolePane).toContainText('Statebox.set · SUCCESS');
    await button('Logs').click();
    await expect(consolePane.locator('code').first()).toBeVisible();
    await choose('get');
    await button('Read').click();
    await expect(inspector.locator('.bench-read code')).toHaveText('0 → 17', { timeout: 15000 });
    await button('State changes').click();
    await expect(consolePane).toContainText('0 → 17');
    await consolePane.locator('summary').filter({ hasText: 'Storage writes' }).first().click();
    await expect(consolePane).toContainText('SHA-256');
    await expect(consolePane).toContainText('Before');
    await expect(consolePane).toContainText('After');
    await button('Contracts').click();
    await button('Playground').click();
    await expect(page).toHaveURL(address);
    await expect.poll(() => page.evaluate(() => history.state.sandbox.path)).toBe(session);
    await page.reload();
    await expect(center.getByLabel('Function', { exact: true })).toHaveValue('get');
    await expect(inspector.locator('.bench-read code')).toHaveText('0 → 17');
    await button('Snapshots · 1').click();
    await button('Restore').click();
    await button('Restore snapshot').click();
    await expect(inspector.locator('.bench-read code')).toHaveText('0', { timeout: 15000 });
    await button('Read').click();
    await expect(inspector.locator('.bench-read code')).toHaveText('0 → 0', { timeout: 15000 });
    await page.getByRole('switch').click();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await center.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await button('Stop & clean up').click();
    await expect(page.getByText(/Cleanup complete/).first()).toBeAttached({ timeout: 30000 });
    expect(errors).toEqual([]);
  } finally {
    const { csrf, live } = await state();
    for (const { id } of live)
      await page.request.post(url, {
        headers: { ...headers, Origin: playground, 'X-SoroBox-Session': csrf },
        data: { action: 'stop', id, requestId: crypto.randomUUID() },
      });
    await expect.poll(async () => (await state()).live.length, { timeout: 30000 }).toBe(0);
  }
});

test('imported testnet contract offers a verified fork address', async ({ page }) => {
  test.setTimeout(60000);
  const address = JSON.parse(
    (await import('node:fs')).readFileSync('contracts/reflector-btc-usd.json', 'utf8'),
  ).contract;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(playground + '/sandbox');
  await page.locator('header .menu').click();
  await page.getByRole('dialog').getByText('New project').click();
  await page.getByLabel('Project name').fill('Live import');
  await button('Create project').click();
  await expect(page.locator('h1')).toHaveText('Live import');
  await button('Contracts').click();
  await button('Import from testnet').click();
  await page.getByLabel('Testnet contract address').fill(address);
  await button('Import contract').click();
  await page.getByRole('dialog').getByText('Open in Playground').click({ timeout: 35000 });
  await button('New environment').click();
  await page.getByLabel('Environment name').fill('Oracle');
  await button('Save environment').click();
  await page.getByLabel('Deployment source 1').selectOption('testnet');
  await expect(page.getByLabel('Testnet address 1')).toHaveValue(address);
});
