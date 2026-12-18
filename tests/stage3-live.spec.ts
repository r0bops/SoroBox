import { test, expect, type Page } from '@playwright/test';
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
  await page.goto(`${playground}/#/new/contracts`);
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Upload WASM' }).click(),
  ]);
  await chooser.setFiles(path);
  await expect(page.getByRole('dialog')).toContainText('Save compiled WASM?');
  await page.getByRole('dialog').getByRole('button', { name: 'Save artifact' }).click();
  await expect(page.getByRole('dialog')).toContainText('Ready for deployment', { timeout: 15000 });
  await page.getByRole('dialog').locator('h2 button').click();
}

async function chooseSource(scope: ReturnType<Page['locator']>, label: string, value: string) {
  const source = scope.getByLabel(label + ' source', { exact: true });
  await source.selectOption({ label: value });
}

// This port and its database belong exclusively to this Playwright run.
test.afterEach(async ({ request }) => {
  const url = playground + '/api/playground/lab';
  const state = async () => (await request.get(url)).json();
  const { csrf, live } = await state();
  for (const run of live) {
    await request.post(url, {
      headers: { Origin: playground, 'X-SoroBox-Session': csrf },
      data: { action: 'stop', id: run.id, requestId: crypto.randomUUID() },
    });
  }
  await expect.poll(async () => (await state()).live.length, { timeout: 60000 }).toBe(0);
  for (const { id } of (await state()).history) {
    const { run } = await (await request.get(url + '/' + id)).json();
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
});

test('real browser Add + Sum: deploy two contracts on one worker, simulate typed vectors, save and replay', async ({
  page,
}) => {
  test.setTimeout(180000);
  await upload(page, add01a);
  await upload(page, sum01d);

  await page.goto(`${playground}/#/new/playground`);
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
  await expect(page.getByText('02 · DEPLOY')).toBeVisible({ timeout: 60000 });
  await page.getByRole('button', { name: 'Deploy privately' }).click();
  await expect(page.getByText(/Private deployments/)).toBeVisible({ timeout: 60000 });
  await expect(lab.locator('.lab-deployment')).toHaveCount(2, { timeout: 60000 });
  const deployments = await lab.locator('.lab-deployment').allTextContents();
  expect(deployments.join('\n')).toContain('Add · C');
  expect(deployments.join('\n')).toContain('Sum · C');
  const contracts = deployments.map((text) => /C[A-Z0-9]{55}/.exec(text)?.[0]).filter(Boolean);
  expect(new Set(contracts).size).toBe(2);
  expect(deployments.join('\n')).toContain('Upload receipt');
  expect(deployments.join('\n')).toContain('Deploy receipt');

  // Call Sum with the Add deployment reference and typed vectors.
  await lab.getByLabel('Contract', { exact: true }).selectOption('Sum');
  await lab.getByLabel('Function', { exact: true }).selectOption('sum');
  const call = lab.locator('.lab-card').filter({ hasText: '03 · FUNCTION CALL' });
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
  await expect(page).toHaveURL(/#\/new\/playground\/edit\//, { timeout: 15000 });
  const savedScenarioUrl = page.url();
  await expect(page.getByRole('button', { name: 'Run all' })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Run all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run all privately' }).click();
  await expect(page.getByText(/PASSED|passed/).first()).toBeVisible({ timeout: 90000 });
  await expect(page.locator('.lab-value')).toContainText('-5', { timeout: 90000 });
  const scenarioId = /edit\/([0-9a-f-]+)/.exec(page.url())?.[1] ?? (await page.evaluate(() => location.hash));
  await page.reload();
  await expect(page.locator('body')).toHaveText(/Add \+ Sum/);

  // Replay again on another fresh worker with fresh deployment addresses.
  await page.goto(`${playground}/#/new/playground`);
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
  await expect(page).toHaveURL(/#\/new\/playground\/edit\//, { timeout: 15000 });
  await page.getByRole('button', { name: 'Run all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run all privately' }).click();
  await expect(page.locator('.lab-value.bad')).toContainText(/Assertion failed/i, { timeout: 90000 });
  await expect(page.getByText(/FAILED/).first()).toBeVisible({ timeout: 90000 });
  await lab.getByRole('button', { name: '← Playground' }).click();
  await expect(page.getByText(/Latest runs/)).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/failed/i).first()).toBeVisible();
});
