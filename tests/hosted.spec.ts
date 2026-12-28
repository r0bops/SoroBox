import { expect, test } from '@playwright/test';

// The API accepts 127.0.0.1 only. Use a separate browser origin to exercise
// the static build without the preview server's API responses masking errors.
test.use({ baseURL: 'http://localhost:5189' });

test.beforeEach(async ({ page }) => {
  page.on('request', (request) => {
    expect(new URL(request.url()).pathname).not.toMatch(/^\/api\//);
  });
});

test('browser projects survive creation, export with files, restore and reopening', async ({ page }) => {
  await page.goto('/sandbox');
  const menu = page.locator('header .menu');
  const dialog = page.getByRole('dialog');
  await menu.click();
  await dialog.getByText('New project').click();
  await dialog.getByLabel('Project name').fill('Hosted');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('h1')).toHaveText('Hosted');
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Hosted');
  await page.getByRole('navigation').getByRole('button', { name: 'Files', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload files' }).click();
  await (await chooser).setFiles({ name: 'example.txt', mimeType: 'text/plain', buffer: Buffer.from('Hello') });
  await expect(page.locator('.files-list')).toContainText('example.txt');
  await menu.click();
  await dialog.getByText('Export project').click();
  await dialog.getByLabel(/Include local files/).check();
  const download = page.waitForEvent('download');
  await dialog.getByText('Download project').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Hosted.sorobox.json');
  await dialog.getByLabel('Close', { exact: true }).click();
  await menu.click();
  await dialog.getByText('Import project').click();
  await dialog.getByLabel('Project file').setInputFiles(await file.path());
  await dialog.getByLabel('Project name').fill('Restored');
  await dialog.getByText('Restore as new project').click();
  await expect(page.locator('h1')).toHaveText('Restored');
  await page.getByRole('navigation').getByRole('button', { name: 'Files', exact: true }).click();
  await page.locator('.files-list').getByText('example.txt').click();
  await expect(dialog.locator('pre')).toHaveText('Hello');
  await dialog.getByLabel('Close', { exact: true }).click();
  await menu.click();
  await dialog.getByText('Open project').click();
  await dialog.getByText('Hosted').click();
  await expect(page.locator('h1')).toHaveText('Hosted');
});

test('hosted demos preview preset inputs and offer a copyable local command', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-write', 'clipboard-read']);
  await page.goto('/demo');
  await page.getByRole('link', { name: 'Open demo playground' }).click();
  const picker = page.getByLabel('Preset', { exact: true });
  await expect(picker).toHaveValue('trustless-work-escrow');
  await expect(page.locator('.preset-results')).toContainText('975 USDC');
  await page.getByLabel('Escrow amount').fill('200');
  await expect(page.locator('.preset-results')).toContainText('195 USDC');
  await picker.selectOption('reflector-oracle');
  await page.reload();
  await expect(picker).toHaveValue('reflector-oracle');
  await expect(page.locator('.preset-results b')).toHaveText(['Ineligible', 'Eligible', 'Ineligible']);
  await page.getByLabel('BTC price drop').fill('5');
  await expect(page.locator('.preset-results b')).toHaveText(['Eligible', 'Eligible', 'Ineligible']);
  await page.getByText('Review 8 planned calls').click();
  await expect(page.locator('.preset-steps li')).toHaveCount(8);
  for (const path of ['/sandbox/playground', '/demo/playground', '/demo/playground?preset=add-sum']) {
    await page.goto(path);
    await page.getByRole('button', { name: 'Copy command' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('npm run dev:playground');
    await expect(page.locator('a[href*="127.0.0.1"]')).toHaveCount(0);
  }
  await page.goto('/demo/playground/stage1');
  await expect(page.getByText('Preview the isolation checks below.')).toBeVisible();
});

for (const width of [1440,390]) {
  test('Full Orbit walkthrough exports a testnet regression without a worker at '+width, async ({page}) => {
    await page.setViewportSize({width,height:width===390?844:900});
    await page.goto('/');
    await page.getByRole('link',{name:'Failed TX → Proven Fix'}).click();
    const dialog=page.getByRole('dialog',{name:'Failed TX → Proven Fix'});
    await expect(dialog).toContainText('Recorded walkthrough');
    await expect(dialog).toContainText('Browser only');
    await expect(dialog).toContainText('Testnet ledger 6,477,629 · Previous ledger 6,477,628');
    await expect(dialog.getByRole('link', { name: /Stellar Expert/ })).toHaveAttribute(
      'href', 'https://stellar.expert/explorer/testnet/tx/d568c20f4d1a1c97d31274be0cc7893e4fe1753f9103520a8f0095cb16aff282');
    await dialog.getByRole('button',{name:/Compare both/}).click();
    await expect(dialog).toContainText('Original · FAIL');
    await expect(dialog).toContainText('Fixed · PASS');
    await expect(dialog.getByRole('table')).toContainText('151,645');
    await expect(dialog.getByRole('heading', {name: 'Events'})).toBeVisible();
    await expect(dialog.locator('summary', {hasText:'non-existent contract function'})).toBeVisible();
    const event = dialog.locator('summary', {hasText:'deposit_accepted'});
    await expect(event).toHaveText(/amount 100 · minted 100/);
    await event.click();
    await expect(dialog.locator('.orbit-events details[open] code')).toContainText('in_successful_contract_call');
    expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole('button',{name:/Export regression/}).click();
    const download=page.waitForEvent('download');
    await dialog.getByRole('button',{name:'Download regression fixture'}).click();
    const file=await download;
    const {readFile}=await import('node:fs/promises');
    expect(JSON.parse(await readFile(await file.path(),'utf8'))).toEqual(
      JSON.parse(await readFile('web/public/failed-tx.sorobox.json','utf8')));
    await dialog.getByLabel('Close',{exact:true}).click();
    await page.locator('.steps .proof-link').click();
    await expect(dialog).toContainText('deposit_min failed');
    const chooser = page.waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Open regression file' }).click();
    await (await chooser).setFiles(await file.path());
    await expect(dialog).toContainText('Imported recording · View only · Not replayed');
    await expect(dialog.getByText('Replay on private worker')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Inspector', exact: true }).click();
    const evidence = page.locator('.recorded-preview');
    await expect(evidence).toContainText('deposit_accepted');
    await expect(evidence).toContainText('Storage change 1');
    await evidence.getByRole('button', { name: 'Compare both runs' }).click();
    await expect(page.locator('h1')).toHaveText('Comparisons');
    await expect(evidence.getByRole('table')).toContainText('151,645');
    expect(await evidence.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await evidence.getByRole('button', { name: 'Return to proof and export' }).click();
    await expect(dialog).toContainText('Imported recording · View only · Not replayed');
  });
}

test('a later capture labels its state and can display event logs from older exports', async ({page}) => {
  const {readFile}=await import('node:fs/promises');
  const bundle = JSON.parse(await readFile('web/public/failed-tx.sorobox.json','utf8'));
  delete bundle.origin.history;
  delete bundle.result.original.events;
  delete bundle.result.fixed.events;
  bundle.digest = 'different recording';
  bundle.result.original.ledger = 6477702;
  await page.route('**/failed-tx.sorobox.json', route => route.fulfill({json:bundle}));
  await page.goto('/sandbox?flow=failed-tx');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Captured at reproduction · Ledger 6,477,702');
  await dialog.getByRole('button',{name:/Compare both/}).click();
  await expect(dialog).not.toContainText('returned 100 shares');
  await dialog.getByText('Event log',{exact:true}).click();
  await expect(dialog.locator('.orbit-events code')).toContainText('[Diagnostic Event]');
});

test('workspace map opens real recorded evidence and personal preset previews', async ({ page }) => {
  await page.goto('/sandbox');
  await expect(page.locator('.heading')).toContainText('Can I ship this version of my Soroban contract');
  const map = page.getByRole('group', { name: 'Workspace tools' });
  const preview = page.locator('.recorded-preview');
  for (const [tool, evidence] of [
    ['Test suites', 'Deposit boundaries'], ['Snapshots', '11 captured reads'],
    ['Inspector', 'Failure log'], ['Comparisons', 'Ledger changes'],
    ['Integrations', 'Reflector Oracle'],
  ]) {
    await map.getByRole('button', { name: 'Open ' + tool }).click();
    await expect(preview).toContainText('Recorded preview');
    await expect(preview).toContainText(evidence);
    await expect(preview.getByRole('link', { name: 'Docker setup' })).toHaveAttribute('href', '/docs/installation#compose');
    if (tool === 'Test suites') await expect(preview.locator('details')).toHaveCount(5);
    await page.goBack();
  }
  await map.getByRole('button', { name: 'Open Playground' }).click();
  await page.getByLabel('Preset', { exact: true }).selectOption('reflector-oracle');
  await expect(page.locator('.preset-results b')).toHaveText(['Ineligible', 'Eligible', 'Ineligible']);
  await page.reload();
  await expect(page.getByLabel('Preset', { exact: true })).toHaveValue('reflector-oracle');
  await page.locator('.center').getByRole('button', { name: 'Failed TX → Proven Fix' }).click();
  await expect(page.getByRole('dialog')).toContainText('Recorded walkthrough');
});

test('hosted viewer refuses a modified regression without contacting the worker', async ({ page }) => {
  const { readFile } = await import('node:fs/promises');
  const proof = JSON.parse(await readFile('web/public/failed-tx.sorobox.json', 'utf8'));
  proof.result.fixed.writes++;
  await page.goto('/sandbox?flow=failed-tx');
  const dialog = page.getByRole('dialog');
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Open regression file' }).click();
  await (await chooser).setFiles({ name: 'changed.sorobox.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(proof)) });
  await expect(dialog.getByRole('status')).toContainText('digest mismatch');
});

test('the sidebar, search and project onboarding open the same proof', async ({page}) => {
  await page.goto('/sandbox');
  const dialog = page.getByRole('dialog');
  const proof = 'Failed TX → Proven Fix';
  await page.getByRole('navigation').getByRole('button', { name: proof }).click();
  await expect(dialog).toContainText('deposit_min failed');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await dialog.getByPlaceholder('Search tools and saved items').fill('failed tx');
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText('deposit_min failed');
  await page.keyboard.press('Escape');
  await page.locator('.summary').getByRole('button', { name: 'New project' }).click();
  await dialog.getByRole('button', { name: new RegExp(proof) }).click();
  await dialog.getByRole('button', { name: '03 Export' }).click();
  await dialog.getByRole('button', { name: 'Versions', exact: true }).click();
  await expect(page.locator('.recorded-preview')).toContainText('compare their ABIs');
});
