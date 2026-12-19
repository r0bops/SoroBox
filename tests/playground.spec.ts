import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

const playground = 'http://127.0.0.1:5192';
const stateboxPath = resolve('artifacts/checkpoint1/sorobox_statebox.wasm');
const protocol31Path = resolve('artifacts/checkpoint1/sorobox_statebox_protocol31.wasm');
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
  await page.getByRole('dialog').locator('.window-bar').getByLabel('Close', { exact: true }).click();
}

test.beforeAll(() => {
  for (const path of [stateboxPath, protocol31Path, isAbovePath, edgePath]) {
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
  await page.goto('/sandbox/contracts');
  await expect(page.locator('footer')).toContainText('No active runtime');
  await expect(page.locator('.record')).toContainText('Legacy metadata');
  await page.locator('.record').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Legacy browser metadata');
  await expect(dialog).toContainText('Interface not verified by the playground');
  await expect(dialog).toContainText(stateboxHash);
  await expect(dialog.getByRole('button', { name: /Reattach WASM/ })).toBeVisible();
});

test('uploads real fixtures, deduplicates, rejects Protocol 31 and shows verified interfaces', async ({
  page,
  request,
}) => {
  await page.goto(playground + '/sandbox/scenarios');
  await page.getByRole('button', { name: 'New private scenario' }).click();
  const prompt = page.getByRole('region', { name: 'Private scenario setup' });
  await expect(prompt).toContainText('Upload a contract');
  await expect(prompt.getByText('Upload WASM')).toBeVisible();
  await page.goto(`${playground}/sandbox/contracts`);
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

  // Protocol 31 is rejected before execution and creates no artifact
  await chooseUpload(page, protocol31Path);
  await saveChosenFile(page);
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Upload rejected · Unsupported protocol', { timeout: 10_000 });
  await expect(dialog).toContainText('Protocol 31');
  await expect(dialog).toContainText('Interface inspection only');
  await expect(dialog).toContainText('get()');
  await expect(dialog).toContainText('Rebuild for Protocol 30');
  await expect(dialog).toContainText('No artifact was saved.');
  await closeDetail(page);

  // Constructor and unsupported argument types are displayed separately with reasons
  await chooseUpload(page, edgePath);
  await saveChosenFile(page);
  dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Ready for deployment', { timeout: 10_000 });
  await expect(dialog).toContainText('Deployment ready');
  await expect(dialog).toContainText('__constructor(seed: u64)');
  await expect(dialog).toContainText('Supported constructor');
  const echo = dialog.locator('.playground-function').filter({ hasText: 'echo(data: bytes) -> bytes' });
  await echo.locator('summary').click();
  await expect(echo).toContainText('Supported signature');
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
  await page.goto(`${playground}/sandbox/contracts`);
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
  await dialog.locator('.window-bar').getByLabel('Close', { exact: true }).click();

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
  await page.goto('/sandbox/contracts');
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
  await page.goto('/sandbox/contracts');
  await expect(page.locator('.record').filter({ hasText: 'Legacy metadata' })).toHaveCount(1);
});

test('reopening a cached row checks the saved bytes again', async ({ page }) => {
  await page.goto(playground + '/sandbox/contracts');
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
  await page.goto(playground + '/sandbox/contracts');
  await page.locator('.record').filter({ hasText: 'sorobox_statebox.wasm' }).first().click();
  await page.getByRole('button', { name: 'Open in playground' }).click();
  const lab = page.locator('.center');
  await lab.getByRole('button', { name: 'New environment', exact: true }).click();
  await page.getByLabel('Environment name').fill('Draft environment');
  await page.getByRole('button', { name: '+ Add actor' }).click();
  await page.getByLabel('Initial XLM').last().fill('1.0000001');
  await page.getByRole('button', { name: 'Save environment' }).click();
  const contract = lab.getByLabel('Deployment contract 1', { exact: true });
  const original = await contract.inputValue();
  const edge = await contract.locator('option').filter({ hasText: 'playground_edge.wasm' }).getAttribute('value');
  await contract.selectOption(edge!);
  await lab.getByRole('button', { name: 'JSON', exact: true }).click();
  const seed = lab.getByLabel('seed JSON');
  await seed.fill('{invalid');
  await lab.getByRole('button', { name: '+ Add deployment' }).click();
  await expect(seed).toHaveValue('{invalid');
  await expect(lab.getByLabel('Deployment contract 2', { exact: true })).toHaveCount(0);
  await contract.selectOption(original);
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

test('private scenario setup explains workers and keeps browser calculations separate', async ({ page }) => {
  await page.goto(playground + '/sandbox/scenarios');
  const privateList = page.getByRole('region', { name: 'Private scenarios' });
  const localList = page.getByRole('region', { name: 'Local tools' });
  const dialog = page.getByRole('dialog');
  await expect(privateList).toContainText('Draft assertion');
  await localList.getByText('New calculation').click();
  await dialog.getByLabel('Name').fill('Browser only');
  await dialog.getByText('Save', { exact: true }).click();
  await dialog.getByText('Save and close').click();
  await expect(localList).toContainText('Browser only');
  await expect(privateList).not.toContainText('Browser only');
  await privateList.getByText('New private scenario').click();
  const prompt = privateList.getByRole('region', { name: 'Private scenario setup' });
  await expect(prompt).toContainText('No private worker is running');
  await prompt.getByText('Draft environment').click();
  await expect(page).toHaveURL(playground + '/sandbox');
  await expect(page.getByLabel('Environment',{exact:true}).locator('option:checked')).toHaveText('Draft environment');
  await expect(page.getByRole('button', { name: 'Start worker' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Build scenario' })).toBeVisible();
});

test('Stage 3 typed editors, JSON view, preset review, failure explanation, keyboard, direct links, mobile and themes', async ({ page }) => {
  const addPath = resolve('artifacts/testing-rounds/01-Stellar-arithmetic/01a-RUN-rs-soroban-env-example_add_i32.wasm');
  const sumPath = resolve('artifacts/testing-rounds/01-Stellar-arithmetic/01d-BLOCKED-rs-soroban-env-example_sum_i32.wasm');
  await page.goto(`${playground}/demo/playground/contracts`);
  for (const path of [addPath, sumPath]) {
    await chooseUpload(page, path);
    await saveChosenFile(page);
    await expect(page.getByRole('dialog')).toContainText('Ready for deployment', { timeout: 10_000 });
    await closeDetail(page);
  }

  await page.goto(`${playground}/demo/playground`);
  const lab = page.locator('.center');
  await lab.getByRole('button', { name: 'New environment', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Environment name').fill('UI Stage 3');
  await page.getByRole('dialog').getByRole('button', { name: 'Save environment' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await lab.getByLabel('Preset', { exact: true }).selectOption('add-sum');
  // Keyboard operation: focus the load button and activate it with Enter.
  const loadPreset = lab.getByRole('button', { name: 'Load preset' });
  await loadPreset.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/SCENARIO EDITOR/)).toBeVisible({ timeout: 15_000 });
  await expect(lab).toContainText('assert · Alice · sum');
  await expect(lab).toContainText('@Sum');
  await expect(lab).toContainText('Deploy Add as Alice');
  await expect(lab).toContainText('Deploy Sum as Alice');

  // Edit a step: switch deployment target and inspect guided/JSON typed argument views.
  await lab.getByRole('button', { name: 'Edit' }).first().click();
  const stepDialog = page.getByRole('dialog');
  await expect(stepDialog.getByLabel('Deployment', { exact: true })).toHaveValue('Sum');
  await expect(stepDialog.getByLabel('Function', { exact: true })).toHaveValue('sum');
  await stepDialog.getByLabel('Deployment', { exact: true }).selectOption('Add');
  await expect(stepDialog.getByLabel('Function', { exact: true }).locator('option')).toContainText(['add(a: i32, b: i32) -> i32']);
  await stepDialog.getByLabel('Deployment', { exact: true }).selectOption('Sum');
  await expect(stepDialog.getByLabel('Function', { exact: true })).toHaveValue('sum');
  const addressSource = stepDialog.getByLabel('add source', { exact: true });
  await expect(addressSource.locator('option')).toContainText(['Contract · Add', 'Contract · Sum']);
  await expect(addressSource).toHaveValue('contract:Add');

  const ints = stepDialog.locator('.lab-argument').filter({ hasText: 'ints · Vec<i32>' });
  await ints.getByRole('button', { name: 'JSON', exact: true }).click();
  const jsonArea = ints.getByLabel('ints JSON');
  await expect(jsonArea).toHaveValue(/"type": "Vec<i32>"/);
  await jsonArea.fill('{invalid');
  await stepDialog.getByRole('button', { name: 'Save step' }).click();
  await expect(stepDialog).toBeVisible();
  await expect(ints).toContainText('ints: invalid JSON');
  await ints.getByRole('button', { name: 'Form', exact: true }).click();
  await expect(ints).toContainText('ints: invalid JSON');
  await expect(jsonArea).toBeVisible();
  await jsonArea.fill(JSON.stringify({
    type: 'Vec<i32>',
    value: [1, -2, 3].map((value) => ({ type: 'i32', value: String(value) })),
  }));
  await ints.getByRole('button', { name: 'Form', exact: true }).click();
  await expect(ints.locator('input[aria-label="i32"]')).toHaveCount(3);
  // Make the first value out of range, save, and verify the server's path error explanation.
  await ints.locator('input[aria-label="i32"]').first().fill('9999999999');
  await stepDialog.getByRole('button', { name: 'Save step' }).click();
  await lab.getByRole('button', { name: 'Save scenario' }).click();
  await expect(lab.locator('.lab-error').filter({ hasText: /outside the i32 range|ints\[0\]/i })).toBeVisible({ timeout: 10_000 });

  // Repair via the JSON editor and save the scenario.
  await lab.getByRole('button', { name: 'Edit' }).first().click();
  const repair = page.getByRole('dialog');
  const repairInts = repair.locator('.lab-argument').filter({ hasText: 'ints · Vec<i32>' });
  await repairInts.getByRole('button', { name: 'JSON', exact: true }).click();
  await repairInts.getByLabel('ints JSON').fill(JSON.stringify({
    type: 'Vec<i32>',
    value: [1, -2, 3].map((value) => ({ type: 'i32', value: String(value) })),
  }));
  await repairInts.getByRole('button', { name: 'Form', exact: true }).click();
  await repair.getByRole('button', { name: 'Save step' }).click();
  await page.getByLabel('Scenario name').fill('Stage 3 UI scenario');
  await lab.getByRole('button', { name: 'Save scenario' }).click();
  await expect(page).toHaveURL(/\/demo\/playground\/edit\//, { timeout: 15_000 });
  await expect(lab.getByText(/assert · Alice · sum/).first()).toBeVisible({ timeout: 15_000 });
  const directUrl = page.url();
  expect(directUrl).toContain('/demo/playground/edit/');
  await page.reload();
  await expect(page.getByLabel('Scenario name')).toHaveValue('Stage 3 UI scenario');

  // Review dialog includes deployments and expected assertions.
  await lab.getByRole('button', { name: 'Step by step' }).click();
  const review = page.getByRole('dialog');
  await expect(review).toContainText('Deploy Add as Alice');
  await expect(review).toContainText('Deploy Sum as Alice');
  await expect(review).toContainText('assert');
  await review.getByRole('button', { name: 'Cancel' }).click();

  // Mobile layout has no horizontal overflow and themes survive a reload.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator('.center').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const theme = page.getByRole('switch', { name: 'Dark mode' });
  const before = await page.locator('html').getAttribute('data-theme');
  await theme.press('Space');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', before ?? 'dark');
  const after = await page.locator('html').getAttribute('data-theme');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', after ?? 'light');
});

test('declarative presets for token, Soroswap and Blend load editable plans without executing', async ({ page, request }) => {
  const uploads = [
    'artifacts/checkpoint1/sorobox_statebox.wasm',
    'artifacts/dependencies/blend-comet-v2.0.0.wasm',
    'artifacts/testing-rounds/07-OpenZeppelin-and-wallet-compatibility/07a-BLOCKED-oz-v0.6.0-upgradeable_v1.wasm',
    'artifacts/testing-rounds/04-Soroswap-token/04a-RUN-core-soroban-token-contract_v0.0.6.wasm',
    'artifacts/testing-rounds/05-Blend-pool/05a-RUN-blend-contracts-v2-pool_v2.0.0.wasm',
    'artifacts/testing-rounds/05-Blend-pool/05b-BLOCKED-blend-contracts-v2-pool-factory_v2.0.0.wasm',
    'artifacts/testing-rounds/05-Blend-pool/05c-BLOCKED-blend-contracts-v2-backstop_v2.0.0.wasm',
    'artifacts/testing-rounds/06-Soroswap-router-and-pair/06d-BLOCKED-core-soroswap_factory.optimized.wasm',
    'artifacts/testing-rounds/06-Soroswap-router-and-pair/06e-INSPECT-core-soroswap_pair.optimized.wasm',
    'artifacts/testing-rounds/06-Soroswap-router-and-pair/06f-BLOCKED-core-soroswap_router.optimized.wasm',
  ];
  for (const path of uploads) {
    const response = await request.post(`${playground}/api/playground/artifacts`, {
      headers: {
        Origin: playground,
        'X-SoroBox-Project': 'demo',
        'X-SoroBox-Playground': 'save',
        'Content-Type': 'application/wasm',
      },
      data: readFileSync(resolve(path)),
    });
    expect([200, 201]).toContain(response.status());
  }
  const cases: Array<[string, string[]]> = [
    ['token-users', ['Token', 'initialize', 'mint', 'balance']],
    ['soroswap-stack', ['Factory', 'Router', 'fee_to_setter', 'get_factory']],
    ['blend-pool', ['Pool', 'Factory', 'Backstop', 'get_admin', 'backstop_token', 'Comet', 'verify child Pool']],
    ['upgrade', ['Install code only', 'verify new code', 'get()']],
  ];
  for (const [preset, expected] of cases) {
    await page.goto(`${playground}/demo/playground`);
    const lab = page.locator('.center');
    await lab.getByLabel('Preset', { exact: true }).selectOption(preset);
    await lab.getByRole('button', { name: 'Load preset' }).click();
    await expect(page.getByText(/SCENARIO EDITOR/)).toBeVisible({ timeout: 15_000 });
    for (const text of expected) await expect(lab).toContainText(text);
    expect(await lab.textContent()).not.toContain('Missing required artifacts');
    if (preset === 'token-users') {
      await lab.getByRole('button', { name: 'Edit', exact: true }).nth(1).click();
      const dialog = page.getByRole('dialog');
      const amount = dialog.getByLabel('Display amount · TEST', { exact: true });
      await expect(amount).toHaveValue('1000');
      await amount.fill('1000.1');
      await expect(dialog).toContainText('Use at most 0 decimal places');
      await amount.fill('9007199254740993');
      await expect(dialog.getByLabel('i128', { exact: true })).toHaveValue('9007199254740993');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
    if (preset === 'soroswap-stack' || preset === 'upgrade') {
      const step = lab.locator('.lab-row').filter({ hasText: preset === 'upgrade' ? 'get()' : 'get_reserves' }).last();
      await step.getByRole('button', { name: 'Edit', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByLabel('Function', { exact: true })).toHaveValue(preset === 'upgrade' ? 'get' : 'get_reserves');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
    if (process.env.SOROBOX_SCREENSHOTS === '1') await page.screenshot({path: 'artifacts/reviews/' + preset + '.png'});
    await lab.getByRole('button', { name: 'Save scenario' }).click();
    await expect(page).toHaveURL(/\/demo\/playground\/edit\//, { timeout: 15_000 });
    await expect(lab).not.toContainText(/outside the|Expected .* received|Missing dependency/i);
  }
});
