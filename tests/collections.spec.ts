import { expect, test, type Page } from '@playwright/test';

const origin = 'http://127.0.0.1:5192';

async function newProject(page: Page, name: string) {
  await page.goto(origin + '/sandbox');
  await page.locator('header .menu').click();
  await page.getByRole('dialog').getByText('New project').click();
  await page.getByLabel('Project name').fill(name);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('h1')).toHaveText(name);
  const project = await page.evaluate(() => history.state.sandbox.project);
  await page.getByRole('button', { name: 'Integrations', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(8);
  return project;
}

test('installed collections open editable private scenarios with project-specific inputs', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(response.url());
  });
  const project = await newProject(page, 'Collection tests');
  const lab = async () =>
    (
      await page.request.get(origin + '/api/playground/lab', {
        headers: { 'X-SoroBox-Project': project },
      })
    ).json();
  const reflector = page.getByRole('article', { name: 'Reflector' });
  await reflector.getByRole('button', { name: 'Install collection' }).click();
  await button('Manage').click();
  await button('Edit copy').click();
  await page
    .getByRole('dialog')
    .getByLabel(/threshold/i)
    .fill('6500');
  await button('Save collection copy').click();
  await expect(reflector).toContainText('Edited');
  await button('Manage').click();
  await expect(
    page
      .getByRole('dialog')
      .locator('dd')
      .filter({ hasText: /^6500$/ }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await button('Observations').click();
  await button('Use saved capture').click();
  await expect(page.getByRole('heading', { name: 'BTC/USD · Bundled capture' })).toBeVisible();
  await button('Installed').click();
  await reflector.getByRole('button', { name: 'Create scenario' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Create scenario' }).click();
  await expect(page.getByText('SCENARIO EDITOR')).toBeVisible();
  const oracle = (await lab()).scenarios[0];
  expect(oracle.metadata.quote.simulationLedger).toBe(6147617);
  expect(oracle.steps.find((s: { id: string }) => s.id === 'below_limit').expected.value).toBe(true);
  await button('Integrations').click();
  const escrowCard = page.getByRole('article', { name: 'Trustless Work' });
  await escrowCard.getByRole('button', { name: 'Install collection' }).click();
  await escrowCard.getByRole('button', { name: 'Create scenario' }).click();
  await expect(page.getByText('SCENARIO EDITOR')).toBeVisible();
  const state = await lab();
  expect(state.live).toHaveLength(0);
  const escrow = state.scenarios.find((s: { name: string }) => s.name === 'Trustless Work Escrow');
  expect(escrow.steps.slice(-3).map((s: { expected: { value: string } }) => s.expected.value)).toEqual([
    '9750000000',
    '250000000',
    '0',
  ]);
  expect(page.url()).toBe(origin + '/sandbox');
  expect(errors).toEqual([]);
});

test('captured live Reflector quote drives a private stress run and offline replay', async ({ page }) => {
  test.skip(process.env.SOROBOX_LIVE_QUOTE !== '1', 'Needs the read-only testnet feed and a private worker.');
  test.setTimeout(180000);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const project = await newProject(page, 'Live quote');
  const reflector = page.getByRole('article', { name: 'Reflector' });
  await reflector.getByRole('button', { name: 'Install collection' }).click();
  await reflector.getByRole('button', { name: 'Create scenario' }).click();
  await button('Capture testnet quote').click();
  await expect(page.getByLabel('BTC/USD observation')).toHaveValue(/^obs-reflector-live-/, {
    timeout: 30000,
  });
  await page.getByRole('dialog').getByRole('button', { name: 'Create scenario' }).click();
  await expect(page.getByText('SCENARIO EDITOR')).toBeVisible();
  const report = await (
    await page.request.get(origin + '/api/playground/lab', { headers: { 'X-SoroBox-Project': project } })
  ).json();
  const scenario = report.scenarios.find(
    (s: { metadata?: { quote?: { contentHash?: string } } }) => s.metadata?.quote?.contentHash,
  );
  expect(scenario.metadata.quote.contentHash).toBe(report.observations[0].hash);
  expect(scenario.steps[1].args[0].value).toBe(scenario.metadata.quote.price);
  expect(scenario.steps[3].args[0].value).toBe(
    ((BigInt(scenario.metadata.quote.price) * 7n) / 10n).toString(),
  );
  await button('Run all').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run all privately' }).click();
  await expect(page.getByText(/PASSED/)).toBeVisible({ timeout: 90000 });
  await button('Durable checkpoints').click();
  await button('Save offline fixture').click();
  await expect(page.getByText('Offline fixture saved')).toBeVisible();
  await page.keyboard.press('Escape');
  await button('Integrations').click();
  await button('Offline fixtures').click();
  await button('Replay offline').first().click();
  await expect(page.getByText(/PASSED/)).toBeVisible({ timeout: 60000 });
  await expect(page.getByText('Captured offline fixture · upstream disabled', { exact: true })).toBeVisible();
  await page.getByText('Runtime, authorization and receipts', { exact: true }).click();
  await expect(page.getByText(/offline-fixture · upstream attempts 0 · matched [1-9]/)).toBeVisible();
});

test('signed fixture confirmation replays the original bytes once', async ({ page }) => {
  const path = process.env.SOROBOX_SIGNED_FIXTURE;
  test.skip(!path, 'Needs a signed capture and a private worker.');
  test.setTimeout(90000);
  await newProject(page, 'Rebound signer');
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('Import fixture JSON').click();
  await (await chooser).setFiles(path!);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Replay offline' }).click();
  const replay = page.waitForResponse(
    (r) => r.url().endsWith('/fixtures') && r.request().postDataJSON().action === 'replayFixture',
    { timeout: 60000 },
  );
  await dialog.getByRole('button', { name: 'Replay with fresh test signers' }).click();
  const response = await replay;
  expect(response.ok()).toBe(true);
  const { run } = await response.json();
  expect(run.branch.rebound).toBe(true);
  expect(run.state).toBe('passed');
  expect(run.transport.misses).toBe(0);
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText(/PASSED/)).toBeVisible();
});

test('catalog filters, details and imported fixtures work on desktop and mobile', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(response.url());
  });
  page.on('requestfailed', (request) => errors.push(request.url()));
  await newProject(page, 'Catalog layout');
  const search = page.getByRole('searchbox', { name: 'Search collections' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const modal = page.getByRole('dialog');
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['dark', 'light']) {
      const toggle = page.getByRole('switch');
      if ((await page.locator('html').getAttribute('data-theme')) !== theme) await toggle.click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.getByRole('article')).toHaveCount(8);
      expect(
        await page
          .locator('.center, .collection-card, .collection-filters')
          .evaluateAll((elements) => elements.every((el) => el.scrollWidth <= el.clientWidth + 1)),
      ).toBe(true);
      await search.fill('lending');
      await expect(page.getByRole('article')).toHaveCount(1);
      await button('Details').click();
      await expect(modal).toContainText('sorobox_lending.wasm');
      await expect(modal).toContainText('Allowed operations');
      expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(search).toHaveValue('lending');
      await search.fill('not a match');
      await button('Clear search').click();
    }
  }
  await button('Installed').click();
  await button('Browse collections').click();
  await button('Offline fixtures').click();
  await expect(page.getByText('No offline fixtures yet')).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await button('Import fixture JSON').click();
  await (await chooser).setFiles('fixtures/examples/add-sum.fixture.json');
  await expect(modal).toHaveAccessibleName('Imported offline fixture');
  await page.keyboard.press('Escape');
  await expect(button('Replay offline')).toBeVisible();
  const download = page.waitForEvent('download');
  await button('Download').click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
  expect(errors).toEqual([]);
});

test('managing installed copies keeps changes local and preserves the selected view', async ({ page }) => {
  await newProject(page, 'Manage integrations');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const installed = button('Installed');
  const original = page.getByRole('article', { name: 'Blend', exact: true });
  const copy = page.getByRole('article', { name: 'Blend copy', exact: true });
  await original.getByRole('button', { name: 'Install collection' }).click();
  await expect(original).toContainText('Installed');
  await installed.click();
  await button('Manage').click();
  await button('Duplicate').click();
  await expect(copy).toBeVisible();
  await original.getByRole('button', { name: 'Manage' }).click();
  await button('Edit copy').click();
  await page.getByLabel('Description', { exact: true }).fill('Local market experiment');
  await button('Save collection copy').click();
  await expect(original).toContainText('Edited');
  await original.getByRole('button', { name: 'Manage' }).click();
  await expect(page.getByRole('dialog')).toContainText('Local market experiment');
  await button('Check for update').click();
  await button('Keep my edited copy').click();
  await expect(original).toContainText('Edited');
  await original.getByRole('button', { name: 'Manage' }).click();
  page.once('dialog', dialog => dialog.accept());
  await button('Rollback').click();
  await expect(original).toContainText('Installed');
  await copy.getByRole('button', { name: 'Manage' }).click();
  page.once('dialog', dialog => dialog.accept());
  await button('Remove').click();
  await expect(copy).toHaveCount(0);
  await expect(installed).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('article')).toHaveCount(1);
});

test('weighted actor policy and both wallet examples are editable before worker startup', async ({
  page,
}) => {
  const project = await newProject(page, 'Signing tests');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const modal = page.getByRole('dialog');
  const card = page.getByRole('article', { name: 'OpenZeppelin' });
  await card.getByRole('button', { name: 'Install collection' }).click();
  for (const name of ['Draft multisig', 'Draft test authenticator']) {
    await card.getByRole('button', { name: 'Manage' }).click();
    await button(name).click();
    await expect(page.getByText('SCENARIO EDITOR')).toBeVisible();
    await button('Integrations').click();
  }
  await button('Environments').click();
  await button('New private environment').click();
  await modal.getByLabel('Environment name').fill('Team approval');
  await modal.getByLabel('Verify actor signatures').check();
  await modal.getByLabel('Use weighted signatures').check();
  await modal.getByLabel('Required weight').fill('3');
  await modal.getByLabel('Weight', { exact: true }).fill('2');
  await button('Save environment').click();
  await expect(modal).not.toBeVisible();
  const state = await (
    await page.request.get(origin + '/api/playground/lab', { headers: { 'X-SoroBox-Project': project } })
  ).json();
  expect(state.live).toHaveLength(0);
  expect(state.scenarios).toHaveLength(2);
  for (const scenario of state.scenarios) expect(scenario.steps[2].walletAuth.alias).toBe('Wallet');
  expect(state.environments.find((e: { name: string }) => e.name === 'Team approval').signerPolicy).toEqual({
    sourceWeight: 1,
    threshold: 3,
    cosigners: [{ name: 'Reviewer', weight: 2 }],
  });
});
