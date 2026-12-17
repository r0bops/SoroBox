import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const playground = 'http://127.0.0.1:5192';
const stateboxPath = resolve('artifacts/checkpoint1/sorobox_statebox.wasm');
const protocol28Path = resolve('artifacts/checkpoint1/sorobox_statebox_protocol28.wasm');
const isAbovePath = resolve('artifacts/playground/is_above.wasm');
const edgePath = resolve('artifacts/playground/playground_edge.wasm');

function hashOf(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

let stateboxHash: string;
let isAboveHash: string;

async function chooseUpload(page: Page, path: string) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Upload WASM' }).click(),
  ]);
  await chooser.setFiles(path);
}

async function saveChosenFile(page: Page) {
  await expect(page.getByRole('dialog')).toContainText('Save compiled WASM?');
  await page.getByRole('dialog').getByRole('button', { name: 'Save artifact' }).click();
}

async function closeDetail(page: Page) {
  await page.getByRole('dialog').locator('h2 button').click();
}

test.beforeAll(() => {
  for (const path of [stateboxPath, protocol28Path, isAbovePath, edgePath]) {
    expect(existsSync(path), `run bash ops/setup-fixture.sh; missing ${path}`).toBe(true);
  }
  stateboxHash = hashOf(stateboxPath);
  isAboveHash = hashOf(isAbovePath);
});

test('ordinary preview rejects playground mutations and preserves legacy metadata inspection', async ({
  page,
  request,
}) => {
  const response = await request.post('/api/playground/artifacts', {
    headers: {
      Origin: 'http://127.0.0.1:5189',
      'X-SoroBox-Playground': 'save',
      'Content-Type': 'application/wasm',
    },
    data: readFileSync(stateboxPath),
  });
  expect(response.status()).toBe(403);
  expect((await response.json()).error.code).toBe('PLAYGROUND_UNAVAILABLE');

  const list = await (await request.get('/api/playground/artifacts')).json();
  expect(list.enabled).toBe(false);
  expect(list.artifacts).toEqual([]);

  await page.addInitScript(
    ({ hash }) => {
      localStorage.setItem(
        'sorobox.local.v1.metadata',
        JSON.stringify([{ name: 'statebox.wasm', protocol: 25, hash, functions: ['get', 'set'] }]),
      );
    },
    { hash: stateboxHash },
  );
  await page.goto('/#/new/contracts');
  await expect(page.locator('footer')).toContainText('No active runtime');
  await expect(page.locator('.record')).toContainText('Legacy metadata');
  await page.locator('.record').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Legacy browser metadata');
  await expect(dialog).toContainText('Interface not verified by the playground');
  await expect(dialog).toContainText(stateboxHash);
  await expect(dialog.getByRole('button', { name: /Reattach WASM/ })).toBeVisible();
});

test('uploads real fixtures, deduplicates, rejects Protocol 28 and shows verified interfaces', async ({
  page,
  request,
}) => {
  await page.goto(`${playground}/#/new/contracts`);
  await expect(page.locator('footer')).toContainText('Private playground');

  // Choose file + explicit save: Statebox
  await chooseUpload(page, stateboxPath);
  await saveChosenFile(page);
  let dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Ready for deployment', { timeout: 10_000 });
  await expect(dialog).toContainText(stateboxHash);
  await expect(dialog).toContainText('2,111 bytes');
  await expect(dialog).toContainText('Required protocol');
  await expect(dialog).toContainText('Protocol 25');
  await expect(dialog).toContainText('Backend ceiling');
  await expect(dialog).toContainText('Compatible');
  await expect(dialog).toContainText('Stored bytes');
  await expect(dialog).toContainText('Verified');
  await expect(dialog).toContainText('get() -> u64');
  await expect(dialog).toContainText('set(value: u64) -> void');
  await expect(dialog).toContainText('add(delta: u64) -> u64');
  await expect(dialog).toContainText('No constructor declared.');
  await expect(dialog).toContainText('Nothing was executed.');

  const search = dialog.getByLabel('Search functions');
  await search.fill('add');
  await expect(dialog.locator('.playground-function').filter({ hasText: 'add(delta: u64)' })).toBeVisible();
  await expect(dialog.locator('.playground-function').filter({ hasText: 'get() -> u64' })).toBeHidden();
  await dialog
    .locator('.playground-function')
    .filter({ hasText: 'add(delta: u64)' })
    .locator('summary')
    .click();
  await expect(dialog.locator('.playground-function').filter({ hasText: 'add(delta: u64)' })).toHaveAttribute(
    'open',
    '',
  );
  await expect(dialog).toContainText('Arguments');
  await expect(dialog).toContainText('delta: u64');
  await closeDetail(page);

  // Drag-and-drop: independent fixture with different types and names
  const isAboveBase64 = readFileSync(isAbovePath).toString('base64');
  await page.evaluate(
    ({ base64, name }) => {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const file = new File([bytes], name, { type: 'application/wasm' });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const event = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      });
      document.querySelector('#app')!.dispatchEvent(event);
    },
    { base64: isAboveBase64, name: 'is_above.wasm' },
  );
  await saveChosenFile(page);
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('is_above(value: i64, limit: i64) -> bool', { timeout: 10_000 });
  await expect(dialog).toContainText('Ready for deployment');
  await expect(dialog).toContainText('No constructor declared.');
  await expect(dialog).not.toContainText('statebox');
  await closeDetail(page);

  // Protocol 28 is rejected before execution and creates no artifact
  await chooseUpload(page, protocol28Path);
  await saveChosenFile(page);
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Upload rejected · Unsupported protocol', { timeout: 10_000 });
  await expect(dialog).toContainText('Protocol 28');
  await expect(dialog).toContainText('Protocol 25');
  await expect(dialog).toContainText('soroban-sdk 25.3.2');
  await expect(dialog).toContainText('No artifact was saved.');
  await closeDetail(page);

  // Constructor and unsupported argument types are displayed separately with reasons
  await chooseUpload(page, edgePath);
  await saveChosenFile(page);
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Unsupported signature', { timeout: 10_000 });
  await expect(dialog).toContainText('Deployment ready');
  await expect(dialog).toContainText('__constructor(seed: u64)');
  await expect(dialog).toContainText('Supported constructor');
  const echo = dialog.locator('.playground-function').filter({ hasText: 'echo(data: bytes) -> bytes' });
  await echo.locator('summary').click();
  await expect(echo).toContainText('Unsupported type bytes.');
  await expect(dialog.locator('.playground-function').filter({ hasText: 'ping() -> u32' })).toBeVisible();
  await closeDetail(page);

  // Duplicate content deduplicates by digest: same record, no extra row
  await chooseUpload(page, stateboxPath);
  await saveChosenFile(page);
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Ready for deployment', { timeout: 10_000 });
  await expect(page.locator('#toast')).toContainText('Artifact already saved');
  await closeDetail(page);

  await expect(page.locator('.record')).toHaveCount(3);
  const list = await (await request.get(`${playground}/api/playground/artifacts`)).json();
  expect(list.enabled).toBe(true);
  expect(list.artifacts).toHaveLength(3);
  expect(list.artifacts.map((artifact: { sha256: string }) => artifact.sha256).sort()).toEqual(
    [stateboxHash, isAboveHash, hashOf(edgePath)].sort(),
  );

  // Reopen after a page reload (server-backed records)
  await page.reload();
  await expect(page.locator('.record')).toHaveCount(3);
  await page.locator('.record').filter({ hasText: 'is_above.wasm' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('is_above(value: i64, limit: i64) -> bool');
  await expect(dialog).toContainText(isAboveHash);
  await closeDetail(page);
});

test('legacy browser metadata requires a matching digest to reattach', async ({ page }) => {
  await page.addInitScript(
    ({ hash }) => {
      localStorage.setItem(
        'sorobox.local.v1.metadata',
        JSON.stringify([{ name: 'is_above.wasm', protocol: 25, hash, functions: ['is_above'] }]),
      );
    },
    { hash: isAboveHash },
  );
  await page.goto(`${playground}/#/new/contracts`);
  const legacyRow = page.locator('.record').filter({ hasText: 'Legacy metadata' });
  await expect(legacyRow).toContainText('Reattach WASM');
  await legacyRow.click();
  let dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Legacy browser metadata');
  await expect(dialog).toContainText(isAboveHash);

  // Wrong file: digest mismatch leaves legacy record untouched
  let [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    dialog.getByRole('button', { name: /Reattach WASM/ }).click(),
  ]);
  await chooser.setFiles(stateboxPath);
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Digest mismatch');
  await expect(dialog).toContainText('record was left unchanged');
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('sorobox.local.v1.metadata') ?? '[]').length),
  ).toBe(1);
  await dialog.locator('h2 button').click();

  // Matching file: verify digest, save, then remove the old browser record
  await legacyRow.click();
  dialog = page.getByRole('dialog');
  [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    dialog.getByRole('button', { name: /Reattach WASM/ }).click(),
  ]);
  await chooser.setFiles(isAbovePath);
  await saveChosenFile(page);
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('is_above(value: i64, limit: i64) -> bool', { timeout: 10_000 });
  await closeDetail(page);
  await expect(page.locator('.record').filter({ hasText: 'Legacy metadata' })).toHaveCount(0);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('sorobox.local.v1.metadata') ?? '[]').length),
  ).toBe(0);
});

test('a digest can move between origins without copying a browser record', async ({ page }) => {
  await page.goto('/#/new/contracts');
  await chooseUpload(page, isAbovePath);
  await page.getByRole('button', { name: /Save metadata only/ }).click();
  await page.locator('.record').filter({ hasText: 'Legacy metadata' }).click();
  const [file] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: /Reattach WASM/ }).click(),
  ]);
  await file.setFiles(isAbovePath);
  const link = await page.getByRole('link', { name: 'Verify in playground' }).getAttribute('href');
  await page.goto(link!.replace('5191', '5192'));
  const [original] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Choose original WASM' }).click(),
  ]);
  await original.setFiles(isAbovePath);
  await saveChosenFile(page);
  await expect(page.getByRole('dialog')).toContainText(isAboveHash);
  await page.goto('/#/new/contracts');
  await expect(page.locator('.record').filter({ hasText: 'Legacy metadata' })).toHaveCount(1);
});

test('reopening a cached row checks the saved bytes again', async ({ page }) => {
  await page.goto(playground + '/#/new/contracts');
  const row = page.locator('.record').filter({ hasText: 'is_above.wasm' });
  await expect(row).toBeVisible();
  await page.route('**/api/playground/artifacts/art_*', (route) =>
    route.fulfill({ status: 500, json: { error: { code: 'ARTIFACT_CORRUPT' } } }),
  );
  await row.click();
  await expect(page.getByRole('dialog')).toContainText('Deployment blocked');
  await expect(page.getByRole('dialog')).not.toContainText('Deployment ready');
});

test('the playground builds and reopens a typed private plan without starting Docker', async ({
  page,
  request,
}) => {
  await page.goto(playground + '/#/new/contracts');
  await page.locator('.record').filter({ hasText: 'sorobox_statebox.wasm' }).first().click();
  await page.getByRole('button', { name: 'Open in playground' }).click();
  const lab = page.locator('.center');
  await lab.getByRole('button', { name: 'New environment', exact: true }).click();
  await page.getByLabel('Environment name').fill('Draft environment');
  await page.getByRole('button', { name: '+ Add actor' }).click();
  await page.getByLabel('Initial XLM').last().fill('1.0000001');
  await page.getByRole('button', { name: 'Save environment' }).click();
  await lab.getByRole('button', { name: 'Build scenario' }).click();
  await page.getByLabel('Scenario name').fill('Draft assertion');
  const dialog = page.getByRole('dialog');
  await lab.getByText('+ Add step').click();
  await dialog.getByLabel('Function', { exact: true }).selectOption('get');
  await dialog.getByText('Save step').click();
  await lab.getByText('+ Add step').click();
  await dialog.getByLabel('Function', { exact: true }).selectOption('set');
  await dialog.getByLabel('Actor', { exact: true }).selectOption('Bob');
  await dialog.getByLabel('Operation').selectOption('apply');
  await dialog.getByLabel('value source').selectOption({ label: 'Step 1 · get result' });
  await dialog.getByText('Save step').click();
  await lab.getByText('Save scenario').click();
  await expect(lab.getByText('Run all', { exact: true })).toBeEnabled();
  await page.reload();
  await expect(lab.getByText(/apply · Bob · set/)).toBeVisible();
  await lab.getByText('Run all', { exact: true }).click();
  await expect(dialog).toContainText('1 private write');
  await dialog.getByText('Cancel').click();
  await expect(page.getByLabel('Scenario name')).toHaveValue('Draft assertion');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await lab.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  const state = await (await request.get(playground + '/api/playground/lab')).json();
  expect(state.live).toHaveLength(0);
  expect(state.scenarios[0].steps[1].args[0].ref).toBe(state.scenarios[0].steps[0].id);
  expect((await request.post('/api/playground/lab')).status()).toBe(403);
});
