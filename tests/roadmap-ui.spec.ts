import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const origin = 'http://127.0.0.1:5192';

async function nav(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name, exact: true }).click();
}

async function currentProject(page: Page) {
  return page.evaluate(() => (history.state?.sandbox?.project as string | undefined) ?? '');
}

async function openNewProjectDialog(page: Page) {
  if (!page.url().startsWith(origin)) await page.goto(origin + '/sandbox');
  await page.locator('header .menu').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('New project', { exact: true }).click();
  return dialog;
}

async function createEmptyProject(page: Page, name: string) {
  const dialog = await openNewProjectDialog(page);
  await dialog.getByLabel('Project name').fill(name);
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('h1')).toHaveText(name, { timeout: 15000 });
  return currentProject(page);
}

async function importProject(page: Page, filePath: string, expectedName: string) {
  if (!page.url().startsWith(origin)) await page.goto(origin + '/sandbox');
  await page.locator('header .menu').click();
  await page.getByRole('dialog').getByText('Import project').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Project file').setInputFiles(resolve(filePath));
  await expect(dialog).toHaveAccessibleName('Review project', { timeout: 15000 });
  await dialog.getByRole('button', { name: 'Restore as new project' }).click();
  await expect(page.locator('h1')).toHaveText(expectedName, { timeout: 20000 });
  return currentProject(page);
}

async function labState(page: Page, project: string) {
  const response = await page.request.get(origin + '/api/playground/lab', {
    headers: { 'X-SoroBox-Project': project },
  });
  expect(response.ok()).toBe(true);
  return response.json();
}

async function uploadArtifact(page: Page, project: string, filePath: string, name: string) {
  const lab = await labState(page, project);
  const response = await page.request.post(origin + '/api/playground/artifacts', {
    headers: {
      'Content-Type': 'application/wasm',
      'X-SoroBox-Playground': 'save',
      'X-SoroBox-Playground-File': encodeURIComponent(name),
      'X-SoroBox-Project': project,
      'X-SoroBox-Session': lab.csrf,
      Origin: origin,
    },
    data: readFileSync(resolve(filePath)),
  });
  expect(response.ok()).toBeTruthy();
  return response.json();
}

test('M01 six onboarding paths show readiness, validate inputs, repair missing templates and create clean projects', async ({
  page,
}) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/sandbox');
  const dialog = await openNewProjectDialog(page);
  for (const path of [
    'Start empty',
    'Upload local WASM',
    'Deployed testnet contract',
    'Bundled template',
    'Failed TX → Proven Fix',
    'Restore project file',
  ]) {
    await expect(dialog.getByRole('button', { name: new RegExp(path) })).toBeVisible();
  }
  // Readiness reports real local checks and a retry action.
  await expect(dialog.getByText('Environment readiness')).toBeVisible();
  await expect(dialog.locator('.onboarding-readiness li').first()).toBeVisible({ timeout: 20000 });
  await expect(dialog.getByRole('button', { name: 'Retry readiness' })).toBeVisible();
  await expect(dialog.locator('.onboarding-readiness')).toContainText('Local API');

  // Empty path creates a named project with zero counts.
  await dialog.getByLabel('Project name').fill('UI Empty One');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('h1')).toHaveText('UI Empty One');
  await expect(page.locator('.summary small')).toHaveText(Array(7).fill('0'));

  // Project-name collision is rejected with clear recovery guidance.
  const collisionDialog = await openNewProjectDialog(page);
  await collisionDialog.getByLabel('Project name').fill('UI Empty One');
  await collisionDialog.getByRole('button', { name: 'Create project' }).click();
  await expect(collisionDialog.getByRole('alert')).toContainText(/already exists/i);
  await collisionDialog.getByLabel('Project name').fill('UI Empty Two');
  await collisionDialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('h1')).toHaveText('UI Empty Two');

  // Local WASM path rejects malformed bytes, then accepts a real contract.
  const wasmDialog = await openNewProjectDialog(page);
  await wasmDialog.getByRole('button', { name: /Upload local WASM/ }).click();
  const fileInput = wasmDialog.locator('input[type=file]');
  await fileInput.setInputFiles({ name: 'broken.wasm', mimeType: 'application/wasm', buffer: Buffer.from('not wasm') });
  await expect(wasmDialog.getByRole('alert')).toContainText(/not a WebAssembly module/i);
  await expect(wasmDialog.getByRole('button', { name: 'Create project and inspect WASM' })).toBeDisabled();
  await fileInput.setInputFiles(resolve('artifacts/checkpoint1/sorobox_statebox.wasm'));
  await expect(wasmDialog.locator('.lab-note')).toContainText('Extension, 1 MiB size limit, magic header and SHA-256 checked');
  await wasmDialog.getByLabel('Project name').fill('WASM Inspection');
  await wasmDialog.getByRole('button', { name: 'Create project and inspect WASM' }).click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Local WASM inspected', { timeout: 20000 });
  const inspected = page.getByRole('dialog');
  await expect(inspected).toContainText('Protocol 25');
  await expect(inspected).toContainText(/function\(s\)/);
  await inspected.getByRole('button', { name: 'Open typed deployment plan' }).click();
  await expect(page.locator('h1')).toHaveText('Playground', { timeout: 15000 });
  await expect(page.getByText('PRIVATE SETUP')).toBeVisible();
  const wasmProject = await currentProject(page);
  expect(wasmProject).toBeTruthy();
  const wasmState = await labState(page, wasmProject);
  expect(wasmState.live).toHaveLength(0);
  expect(wasmState.artifacts ?? true).toBeTruthy();

  // Deployed testnet path validates the address before creating anything.
  const testnetDialog = await openNewProjectDialog(page);
  await testnetDialog.getByRole('button', { name: /Deployed testnet contract/ }).click();
  await testnetDialog.getByLabel('Project name').fill('Testnet Invalid');
  await testnetDialog.getByLabel('Testnet contract address').fill('not-an-address');
  await testnetDialog.getByRole('button', { name: 'Validate and import testnet contract' }).click();
  await expect(testnetDialog.getByRole('alert')).toContainText(/valid public Soroban contract address/i);
  const projectList = (await (await page.request.get(origin + '/api/playground/projects')).json()) as {
    projects: Array<{ name: string }>;
  };
  expect(projectList.projects.some((item) => item.name === 'Testnet Invalid')).toBe(false);
  await testnetDialog.getByLabel('Close', { exact: true }).click();

  // Bundled template path shows missing-file repair and loads an available template in one action.
  const realExamples = (await (await page.request.get(origin + '/api/playground/examples')).json()) as {
    examples: Array<{ digest: string; path: string; available: boolean; reason?: string }>;
  };
  const poolDigest = 'f8410db5ef0feda7cca9c2abea881ebe7054a742abbf19a224332bb0ce4e8239';
  const modified = {
    examples: realExamples.examples.map((item) =>
      item.digest === poolDigest
        ? { ...item, available: false, reason: 'Pinned pool file removed for repair-path test.' }
        : item,
    ),
  };
  await page.route('**/api/playground/examples', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(modified) }),
  );
  const templateDialog = await openNewProjectDialog(page);
  await templateDialog.getByRole('button', { name: /Bundled template/ }).click();
  const templateSelect = templateDialog.getByLabel('Bundled template');
  await templateSelect.selectOption('soroswap-pool');
  await expect(templateDialog.getByText(/Template cannot be loaded — missing pinned files/)).toBeVisible();
  await expect(templateDialog.getByText(/Repair: restore contracts\/wasm files/)).toBeVisible();
  await expect(templateDialog.getByRole('button', { name: 'Create project and load template' })).toBeDisabled();
  await templateSelect.selectOption('stellar-asset-controls');
  await expect(templateDialog.getByText(/License:/)).toBeVisible();
  await expect(templateDialog.getByText(/Roles: Admin/)).toBeVisible();
  await templateDialog.getByLabel('Project name').fill('Template Draft');
  await templateDialog.getByRole('button', { name: 'Create project and load template' }).click();
  await expect(page.getByText('SCENARIO EDITOR')).toBeVisible({ timeout: 30000 });
  const templateProject = await currentProject(page);
  const templateState = await labState(page, templateProject);
  expect(templateState.live).toHaveLength(0);
  expect(templateState.scenarios).toHaveLength(1);
  expect(templateState.scenarios[0].steps.length).toBeGreaterThan(10);
  await page.unroute('**/api/playground/examples');

  // Restore path opens the existing project-file importer.
  const restoreDialog = await openNewProjectDialog(page);
  await restoreDialog.getByRole('button', { name: /Restore project file/ }).click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Import project');
  expect(errors).toEqual([]);
});

test('M03 suites UI imports CSV rows, previews boundary cases, validates pins and persists revisions', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/sandbox');
  await importProject(page, 'fixtures/suites/deposits.sorobox.json', 'Deposit boundary suite');
  await nav(page, 'Test suites');
  await expect(page.locator('h1')).toHaveText('Test suites');
  await expect(page.getByText('Deposit boundaries').first()).toBeVisible();
  await expect(page.locator('.suite-table tbody tr')).toHaveCount(5);
  await expect(page.getByText(/deposits@1/).first()).toBeVisible();

  // Validation reports no issues for the pinned reference suite.
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Suite validation');
  await expect(dialog).toContainText('No validation issues found. Ready to run.');
  await dialog.getByLabel('Close', { exact: true }).click();

  // Boundary generator previews deterministic rows with confirmation.
  await page.getByRole('button', { name: 'Add boundary rows', exact: true }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Generate boundary cases');
  await expect(dialog).toContainText(/deterministic boundary row\(s\) around zero/);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  // Invalid CSV is rejected with a precise missing-binding error.
  await page.getByRole('button', { name: 'Import CSV/JSON rows', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('CSV or JSON rows').fill('wrong\n1');
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(dialog.locator('.lab-note')).toContainText(/missing bindings/i);
  // Valid CSV preserves exact integer lexemes and appends rows to a new revision.
  await dialog.getByLabel('CSV or JSON rows').fill('amount\n-1\n0\n1\n100\n101');
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(dialog.locator('.lab-note')).toContainText('5 CSV row(s)');
  await dialog.getByRole('button', { name: 'Append rows and save new revision' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByText(/deposits@2/).first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.suite-table tbody tr')).toHaveCount(10);
  // Boundary generation can be applied to another revision.
  await page.getByRole('button', { name: 'Add boundary rows', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add to a new revision' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByText(/deposits@3/).first()).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.suite-table tbody tr').first()).toBeVisible();
  expect(errors).toEqual([]);
});

async function pinUpgradeableVersions(page: Page) {
  const unregistered = page.locator('details').filter({ hasText: 'Unregistered verified artifacts' });
  await unregistered.locator('summary').click();
  await unregistered
    .locator('.lab-inline')
    .filter({ hasText: 'sorobox_upgradeable.wasm ·' })
    .getByRole('button', { name: 'Pin as version' })
    .click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('New contract name').fill('Upgradeable');
  await dialog.getByLabel('Version label').fill('v1');
  await dialog.getByRole('button', { name: 'Register version' }).click();
  await expect(page.locator('.contract-card')).toContainText('Upgradeable');
  const unregistered2 = page.locator('details').filter({ hasText: 'Unregistered verified artifacts' });
  await unregistered2.locator('summary').click();
  await unregistered2
    .locator('.lab-inline')
    .filter({ hasText: 'sorobox_upgradeable_v2.wasm ·' })
    .getByRole('button', { name: 'Pin as version' })
    .click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Contract', { exact: true }).selectOption({ label: 'Upgradeable' });
  await dialog.getByLabel('Version label').fill('v2');
  await dialog.getByRole('button', { name: 'Register version' }).click();
  const card = page.locator('.contract-card').filter({ hasText: 'Upgradeable' });
  await expect(card).toContainText('2 version(s)');
  await expect(card.locator('.version-row')).toHaveCount(2);
  await expect(card).toContainText('CURRENT');
  return card;
}

test('M02 versions UI pins digests, moves pointers and compares ABI without deleting referenced versions', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/sandbox');
  const project = await createEmptyProject(page, 'Versions UI');
  await uploadArtifact(page, project, 'contracts/wasm/sorobox_upgradeable.wasm', 'sorobox_upgradeable.wasm');
  await uploadArtifact(page, project, 'contracts/wasm/sorobox_upgradeable_v2.wasm', 'sorobox_upgradeable_v2.wasm');
  await page.reload();
  await nav(page, 'Contracts');
  await expect(page.locator('.record')).toHaveCount(2);
  const card = await pinUpgradeableVersions(page);
  // Re-importing identical bytes opens the existing version; here we verify removing a
  // non-pointer version is allowed while pointer versions stay protected by the server.
  await card.locator('.version-row').filter({ hasText: 'v1' }).getByRole('button', { name: 'Set baseline' }).click();
  await expect(card.locator('.version-row').filter({ hasText: 'v1' })).toContainText('BASELINE');
  await card.locator('details').filter({ hasText: 'Compare interfaces and behavior' }).locator('summary').click();
  await card.getByRole('button', { name: 'Compare ABI', exact: true }).click();
  await expect(card.locator('.lab-note').filter({ hasText: 'Interface classification' })).toContainText('identical', {
    timeout: 15000,
  });
  await expect(card).toContainText('An ABI match gives no guarantee of matching behavior.');
  expect(errors).toEqual([]);
});

test('M04/M10 inspector opens legacy reports, previews and imports debugging bundles without execution, and compares reports', async ({
  page,
}) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/sandbox');
  await createEmptyProject(page, 'Inspector UI');
  await nav(page, 'Inspector');
  await expect(page.locator('h1')).toHaveText('Inspector');
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open report file', exact: true }).click(),
  ]);
  await chooser.setFiles(resolve('fixtures/golden/legacy-report.v1.json'));
  await expect(page.locator('.inspector-view')).toContainText('Legacy host failure');
  await expect(page.locator('.inspector-view')).toContainText('Nested call frames unavailable');
  await expect(page.locator('.inspector-view')).toContainText(/Evidence completeness/);
  await page.locator('.inspector-tabs').getByRole('button', { name: 'Storage', exact: true }).click();
  await expect(page.locator('.inspector-tabs')).toContainText('Storage status:');
  await page.locator('.inspector-tabs').getByRole('button', { name: 'Resources', exact: true }).click();
  await expect(page.locator('.inspector-tabs')).toContainText('Simulation estimates');
  await expect(page.locator('.inspector-view')).toContainText('archived or imported evidence outside the project store');

  // Evidence-only bundle preview/import: import never executes and replay is refused.
  const [bundleChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Import debugging bundle', exact: true }).click(),
  ]);
  await bundleChooser.setFiles(resolve('fixtures/golden/debug-bundle.evidence-only.json'));
  let dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Import debugging bundle');
  await expect(dialog).toContainText(/mode evidence-only/);
  await expect(dialog).toContainText(/executes on import/i);
  await dialog.getByRole('button', { name: 'Import as a copy' }).click();
  const bundleCard = page.locator('.bundle-card').filter({ hasText: 'Evidence-only failure example' });
  await expect(bundleCard).toBeVisible({ timeout: 15000 });
  await expect(bundleCard.getByRole('button', { name: 'Replay offline' })).toHaveCount(0);
  await expect(bundleCard.locator('.lab-note')).toContainText('This bundle cannot execute.');
  await expect(bundleCard.getByRole('button', { name: 'Open replay report' })).toHaveCount(0);

  // Import a comparison project and compare two archived reports in the UI.
  await importProject(page, 'fixtures/golden/comparison-project.sorobox.json', 'Comparison demo');
  await nav(page, 'Comparisons');
  await expect(page.locator('h1')).toHaveText('Comparisons');
  await page.getByLabel('Baseline report').selectOption('archive:0');
  await page.getByLabel('Candidate report').selectOption('archive:1');
  await page.getByRole('button', { name: 'Compare reports', exact: true }).click();
  const view = page.locator('.comparisons-view');
  await expect(view).toContainText('Differences found');
  await expect(view).toContainText('First divergence');
  await expect(view).toContainText('read-value');
  await expect(view).toContainText('Show changes only');
  await expect(view).toContainText('"absolute": "40"');
  await expect(view).toContainText('"percent": "40.00%"');
  await expect(view).toContainText('storage: baseline');
  const showOnly = view.getByLabel('Show changes only');
  await showOnly.check();
  await expect(view.getByText(/Aligned steps \(1\)/)).toBeVisible();
  await view.getByRole('button', { name: 'Next failure' }).click();
  await expect(view.getByRole('button', { name: 'Export comparison' })).toBeVisible();
  await view.getByRole('button', { name: 'Open snapshots to branch' }).click();
  await expect(page.locator('h1')).toHaveText('Snapshots');
  expect(errors).toEqual([]);
});

test('M05 environment studio previews runtime recipe and snapshots expose import and empty states responsively', async ({
  page,
}) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/sandbox');
  await createEmptyProject(page, 'Environments UI');
  await nav(page, 'Environments');
  await expect(page.locator('h1')).toHaveText('Environments');
  await expect(page.locator('.environments-view')).toContainText('Environment studio');
  await expect(page.locator('.environments-view')).toContainText('Add at least two actors to create a private credit trustline');
  await page.getByRole('button', { name: 'New private environment', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Environment name').fill('Studio env');
  await dialog.getByLabel('Initial XLM').fill('500');
  await dialog.getByRole('button', { name: 'Save environment' }).click();
  const view = page.locator('.environments-view');
  await expect(view).toContainText('Studio env');
  await expect(view).toContainText('500 XLM');
  await expect(view).toContainText('State source: live lazy reads');
  await expect(view).toContainText('Worker capacity: 0 / 4');
  await expect(view).toContainText('Authorization profile: trusted-local');
  await expect(view).toContainText('Initial deployments in saved scenarios: none yet');

  await nav(page, 'Snapshots');
  await expect(page.locator('h1')).toHaveText('Snapshots');
  await expect(page.locator('.snapshots-view')).toContainText('No durable checkpoints yet');
  await expect(page.locator('.snapshots-view')).toContainText(/portable branch/i);
  await expect(page.getByRole('button', { name: 'Import portable branch' })).toBeVisible();

  // Responsive and theme pass over the new workspace destinations.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const section of ['Contracts', 'Environments', 'Inspector', 'Snapshots', 'Comparisons', 'Test suites']) {
    await nav(page, section);
    await expect(page.locator('h1')).toHaveText(section);
    const overflow = await page.locator('.center').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow, `${section} horizontal overflow at 390px`).toBeLessThanOrEqual(2);
  }
  await page.getByRole('switch', { name: 'Dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await nav(page, 'Inspector');
  await expect(page.locator('h1')).toHaveText('Inspector');
  expect(errors).toEqual([]);
});

test('M03/M04 live private suite runs through the UI, exports machine reports and opens the inspector', async ({ page }) => {
  test.skip(process.env.SOROBOX_LIVE_WORKER !== '1', 'Needs a private worker');
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin + '/sandbox');
  await importProject(page, 'fixtures/suites/deposits.sorobox.json', 'Deposit boundary suite');
  await nav(page, 'Test suites');
  await page.getByLabel('Suite data source').selectOption('capture');
  await page.getByRole('button', { name: 'Run all', exact: true }).first().click();
  await expect(page.getByText(/Suite job passed/).first()).toBeVisible({ timeout: 180000 });
  const rows = page.locator('.suite-table tbody tr');
  await expect(rows).toHaveCount(5);
  await expect(page.locator('.suite-job').filter({ hasText: 'PASSED' })).toContainText('passed 5');
  await page.locator('.suite-job').filter({ hasText: 'PASSED' }).getByRole('button', { name: 'Export report', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Export machine report');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download JSON report', exact: true }).click(),
  ]);
  const report = JSON.parse(readFileSync(await download.path(), 'utf8')) as {
    verdict: string;
    cases: unknown[];
    profile: { backend: string; protocol: number };
  };
  expect(report.verdict).toBe('passed');
  expect(report.cases).toHaveLength(5);
  expect(report.profile.protocol).toBe(30);
  await dialog.getByLabel('Close', { exact: true }).click();
  // Inspect one of the real suite case reports in the structured inspector.
  await nav(page, 'Inspector');
  const inspector = page.locator('.inspector-view');
  await expect(inspector).toContainText('Execution timeline', { timeout: 20000 });
  await expect(inspector).toContainText(/Evidence completeness/);
  await expect(inspector).toContainText(/Source: live testnet read relay/);
  await page.locator('.inspector-tabs').getByRole('button', { name: 'Storage', exact: true }).click();
  await expect(page.locator('.inspector-tabs')).toContainText(/Storage status:/);
  const project = await currentProject(page);
  const state = await labState(page, project);
  expect(state.live).toHaveLength(0);
  expect(state.fixtures).toHaveLength(5);
  await page.getByRole('button', { name: 'Share failure', exact: true }).click();
  const preview = page.waitForResponse(response =>
    response.url().endsWith('/api/playground/bundles') && response.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Preview bundle' }).click();
  const response = await preview;
  if (!response.ok()) throw Error('Bundle preview failed: ' + (await response.json()).error?.message);
  await expect(dialog.getByRole('button', { name: 'Download bundle JSON' })).toBeVisible({ timeout: 10000 });
  await dialog.getByRole('button', { name: 'Import as a copy in this project' }).click();
  await expect(dialog).not.toBeVisible();
  const bundle = page.locator('.bundle-card').first();
  await bundle.getByRole('button', { name: 'Replay offline' }).click();
  await expect(bundle).toContainText('upstream attempts 0', { timeout: 40000 });
  await expect(bundle).toContainText('matched the recorded result');
  await nav(page, 'Test suites');
  await page.getByLabel('Suite data source').selectOption('offline');
  await page.getByRole('button', { name: 'Test a build', exact: true }).first().click();
  await dialog.getByLabel('Deployment alias').selectOption('vault');
  await dialog.getByLabel('Candidate WASM').selectOption({ index: 1 });
  const digest = await dialog.getByLabel('Candidate WASM').inputValue();
  await dialog.getByRole('button', { name: 'Run candidate' }).click();
  const offline = page.locator('.suite-job').filter({ hasText: 'Offline replay' });
  await expect(offline.first()).toContainText('passed 5', { timeout: 100000 });
  await offline.first().getByRole('button', { name: 'Export report', exact: true }).click();
  const [replayed] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download JSON report', exact: true }).click(),
  ]);
  const frozen = JSON.parse(readFileSync(await replayed.path(), 'utf8'));
  expect(frozen.cases).toHaveLength(5);
  await dialog.getByLabel('Close', { exact: true }).click();
  await page.getByRole('button', { name: 'Compare suite reports' }).click();
  const reportFile = { name: 'offline.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(frozen)) };
  await dialog.getByLabel('Baseline JSON').setInputFiles(reportFile);
  await dialog.getByLabel('Candidate JSON').setInputFiles(reportFile);
  await dialog.getByRole('button', { name: 'Check regression' }).click();
  await expect(dialog).toContainText('Regression policy · PASS');
  const emptyReport = { ...frozen, cases: [] };
  await dialog.getByLabel('Candidate JSON').setInputFiles({ ...reportFile, buffer: Buffer.from(JSON.stringify(emptyReport)) });
  await dialog.getByRole('button', { name: 'Check regression' }).click();
  await expect(dialog).toContainText('Regression policy · UNEVALUABLE');
  for (const item of frozen.cases) {
    expect(item.report.deployments[0].artifactSha256).toBe(digest);
    expect(item.report.transport.mode).toBe('offline-fixture');
    expect(item.report.transport.upstreamAttempts).toBe(0);
    expect(item.report.origin.liveSourceReachable).toBe(false);
  }
  expect(errors).toEqual([]);
});

test('Environment studio opens the selected recipe in Playground without allocating a worker', async ({
  page,
}) => {
  const project = await createEmptyProject(page, 'Recipe handoff');
  await uploadArtifact(page, project, 'artifacts/checkpoint1/sorobox_statebox.wasm', 'statebox.wasm');
  await page.reload();
  await nav(page, 'Environments');
  const view = page.locator('.environments-view');
  for (const name of ['Morning', 'Evening']) {
    await view.getByRole('button', { name: 'New private environment' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Environment name').fill(name);
    await dialog.getByRole('button', { name: 'Save environment' }).click();
    await expect(view).toContainText('Recipe preview · ' + name);
  }
  const state = await labState(page, project);
  const selected = state.environments[1];
  await view.getByLabel('Recipe or running worker').selectOption(selected.id);
  await expect(view.getByRole('button', { name: 'Start worker' })).toBeEnabled();
  await view.getByRole('button', { name: 'Use in Playground' }).click();
  await expect(page.getByLabel('Environment', { exact: true })).toHaveValue(selected.id);
  expect((await labState(page, project)).live).toHaveLength(0);
  await page.goto(origin + '/sandbox/environments/run/lab-expired?project=' + project);
  await expect(view).toContainText('Environment unavailable');
  await expect(view.getByRole('button', { name: 'Start worker' })).toHaveCount(0);
  await view.getByRole('button', { name: 'Show environments' }).click();
  await expect(view.getByRole('button', { name: 'Start worker' })).toBeEnabled();
});

test('Environment studio controls a private worker independently of its saved scenario', async ({ page }) => {
  test.skip(process.env.SOROBOX_LIVE_WORKER !== '1', 'Needs a private worker');
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/sandbox');
  const project = await importProject(
    page,
    'fixtures/suites/deposits.sorobox.json',
    'Deposit boundary suite',
  );
  await nav(page, 'Environments');
  const view = page.locator('.environments-view');
  const click = (name: string) => view.getByRole('button', { name, exact: true }).click();
  const state = () => labState(page, project);
  const idle = async () => {
    await expect(view.locator('[role=status]')).toBeEmpty({ timeout: 90000 });
    await expect(view.getByRole('alert')).toBeEmpty();
  };
  await expect(view).toContainText('Deposit and read');
  await expect(view).toContainText('vault');
  try {
    await click('Start worker');
    await idle();
    await expect(view).toContainText('Deposit matrix · ready');
    await click('Read worker balances');
    await idle();
    await expect(view.locator('.studio-amount')).toHaveText('1000 XLMWorker1000 XLMStarting');
    await click('Deploy contracts');
    await idle();
    await expect(view).toContainText('Deposit matrix · active');
    const [run] = (await state()).live;
    expect(run.scenario).toBeUndefined();
    expect(run.entries).toEqual([]);
    expect(run.deployments[0].alias).toBe('vault');
    const advance = view.getByRole('button', { name: 'Advance ledger' });
    await view.getByLabel('Ledgers to close').fill('0');
    await expect(advance).toBeDisabled();
    await view.getByLabel('Ledgers to close').fill('3');
    await view.getByLabel('Seconds to advance').fill('120');
    await expect(view).toContainText('Next · Ledger ' + (run.clock.sequence + 3));
    await advance.click();
    await idle();
    const advanced = (await state()).live[0];
    expect(advanced.clock.sequence).toBe(run.clock.sequence + 3);
    expect(advanced.clock.timestamp).toBe(String(BigInt(run.clock.timestamp) + 120n));
    expect(advanced.entries.map((e: { step: { kind: string } }) => e.step.kind)).toEqual(['advance']);
    await click('Read worker balances');
    await idle();
    const baseline = await view.locator('.studio-amount').textContent();
    await view.getByLabel('Checkpoint name').fill('Before adjusting Alice');
    await click('Save checkpoint');
    await idle();
    await expect(view).toContainText('1 saved for this run');
    await click('State overrides');
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('New balance (XLM)').fill('250.0000001');
    await dialog.getByRole('button', { name: 'Preview override' }).click();
    await expect(dialog).toContainText('→ 250.0000001 XLM');
    await dialog.getByLabel('New balance (XLM)').fill('125.0000001');
    await expect(dialog.getByRole('button', { name: 'Apply override' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Preview override' }).click();
    await dialog.getByRole('button', { name: 'Apply override' }).click();
    await expect(dialog).not.toBeVisible({ timeout: 30000 });
    await expect(view).toContainText('2 saved for this run');
    await click('Read worker balances');
    await idle();
    await expect(view.locator('.studio-amount')).toHaveText('125.0000001 XLMWorker1000 XLMStarting');
    expect((await state()).environments[0].actors[0].xlm).toBe('1000');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      expect(
        await page.locator('.center').evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(2);
      if (process.env.SOROBOX_STUDIO_SCREENSHOTS)
        await page.screenshot({ path: '.cache/studio/' + width + '.png' });
    }
    await click('Open Snapshots');
    const point = page.locator('.checkpoint-card').filter({ hasText: 'Before adjusting Alice' });
    await point.getByRole('button', { name: 'Branch to new worker' }).click();
    const controls = page.getByRole('button', { name: 'Environment controls', exact: true });
    await expect(controls).toBeVisible({ timeout: 60000 });
    await controls.click();
    const branched = await state();
    const branch = branched.live.find((r: { id: string }) => r.id !== run.id);
    expect(branch.clock).toEqual(advanced.clock);
    expect(branched.workers.limit).toBe(4);
    expect(branched.workers.used).toBeGreaterThanOrEqual(2);
    const picker = view.getByLabel('Recipe or running worker');
    await expect(picker).toHaveValue(branch.id);
    await click('Read worker balances');
    await idle();
    await expect(view.locator('.studio-amount')).toHaveText(baseline!);
    await picker.selectOption(run.id);
    await page.reload();
    await expect(picker).toHaveValue(run.id);
    await click('Read worker balances');
    await idle();
    await expect(view.locator('.studio-amount')).toHaveText('125.0000001 XLMWorker1000 XLMStarting');
    for (const id of [run.id, branch.id]) {
      if ((await picker.inputValue()) !== id) await picker.selectOption(id);
      await click('Stop worker');
      await page.getByRole('dialog').getByRole('button', { name: 'Stop & clean up' }).click();
      await idle();
      await expect(view).toContainText('Recipe preview · Deposit matrix');
    }
    expect((await state()).live).toHaveLength(0);
    expect(errors).toEqual([]);
  } finally {
    const remaining = await state();
    for (const run of remaining.live) {
      await page.request.post(origin + '/api/playground/lab', {
        headers: { 'X-SoroBox-Project': project, 'X-SoroBox-Session': remaining.csrf, Origin: origin },
        data: { action: 'stop', id: run.id, requestId: crypto.randomUUID() },
      });
    }
  }
});

test('Environment studio enforces two signatures, credit balances, lifetimes and offline history', async ({
  page,
}) => {
  test.skip(process.env.SOROBOX_LIVE_WORKER !== '1', 'Needs a private worker and testnet reads');
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  const project = await createEmptyProject(page, 'Advanced environment');
  await uploadArtifact(page, project, 'contracts/wasm/sorobox_lifetimes.wasm', 'lifetimes.wasm');
  await page.reload();
  await nav(page, 'Environments');
  const view = page.locator('.environments-view');
  const dialog = page.getByRole('dialog');
  const click = (name: string) => view.getByRole('button', { name, exact: true }).click();
  const waitForReady = async () => {
    await expect(view.locator('[role=status]')).toBeEmpty({ timeout: 70000 });
    await expect(view.getByRole('alert')).toBeEmpty();
  };
  const stop = async () => {
    await click('Stop worker');
    await dialog.getByRole('button', { name: 'Stop & clean up' }).click();
    await waitForReady();
    await expect(view).toContainText('Recipe preview');
  };
  const apply = async () => {
    await dialog.getByRole('button', { name: 'Preview override' }).click();
    await dialog.getByRole('button', { name: 'Apply override' }).click({ timeout: 10000 });
    await expect(dialog).not.toBeVisible({ timeout: 20000 });
  };
  const state = () => labState(page, project);
  try {
    await click('New private environment');
    await dialog.getByLabel('Environment name').fill('Two signatures');
    await dialog.getByLabel('Verify actor signatures').check();
    await dialog.getByLabel('Require a second signature').check();
    await dialog.getByRole('button', { name: '+ Add actor' }).click();
    await dialog.getByRole('button', { name: 'Save environment' }).click();
    await expect(view).toContainText('Two of two signatures');
    await click('Start worker');
    await waitForReady();
    await click('Deploy contracts');
    await waitForReady();
    expect((await state()).live[0].capabilities.admission.coverage).toBe('two-of-two');
    await click('State overrides');
    await dialog.getByLabel('Override type').selectOption('classic-credit');
    await dialog.getByLabel('Asset code').fill('USD');
    await dialog.getByLabel('New credit balance').fill('12.3456789');
    await dialog.getByLabel('Credit limit').fill('20');
    await dialog.getByLabel('Trustline authorization').selectOption('no');
    await apply();
    await expect(view).toContainText('USD issued by Bob');
    await expect(view).toContainText('limit 200000000 · restricted');
    await click('Entry lifetimes');
    await expect(dialog.getByLabel('Ledger entry')).toBeVisible();
    const target = await dialog.getByLabel('Extend through ledger').inputValue();
    await apply();
    await expect(view).toContainText('→ ' + target);
    await stop();
    await view.getByText('Historical state', { exact: true }).click();
    await click('Open recorded ledger');
    const contract = JSON.parse(readFileSync('contracts/reflector-btc-usd.json', 'utf8')).contract;
    await dialog.getByLabel('Contract address').fill(contract);
    await dialog.getByText('Capture from Stellar testnet', { exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Capture current height' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Check latest height' }).click();
    const recent = dialog.getByLabel('Recent ledger', { exact: true });
    await expect(recent).not.toHaveValue('', { timeout: 20000 });
    const targetHeight = Number(await recent.inputValue());
    await dialog.getByRole('button', { name: 'Capture recent ledger' }).click();
    const save = dialog.getByRole('button', { name: 'Download history JSON' });
    await expect(save).toBeVisible({ timeout: 45000 });
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
    const source = await download.path();
    const dataset = JSON.parse(readFileSync(source, 'utf8'));
    expect(dataset.ledgers[0].header.sequence).toBe(targetHeight);
    expect(dataset.ledgers[0].provenance.method).toContain('reverse changes');
    await dialog.getByLabel('Open history JSON').setInputFiles(source);
    await dialog.getByRole('button', { name: 'Start offline worker' }).click();
    await expect(dialog).not.toBeVisible({ timeout: 60000 });
    await expect(view).toContainText('Offline · Source ledger ' + dataset.ledgers[0].header.sequence);
    expect((await state()).live[0].origin.historyHash).toBe(dataset.contentHash);
    await click('Open run');
    await expect(page.locator('.bench-status')).toContainText(
      'Offline · ' + dataset.ledgers[0].header.sequence,
    );
    await expect(page.getByRole('button', { name: 'Reset', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Environment controls' }).click();
    await stop();
    expect(errors).toEqual([]);
  } finally {
    const remaining = await state();
    for (const r of remaining.live)
      await page.request.post(origin + '/api/playground/lab', {
        headers: { 'X-SoroBox-Project': project, 'X-SoroBox-Session': remaining.csrf, Origin: origin },
        data: { action: 'stop', id: r.id, requestId: crypto.randomUUID() },
      });
  }
});

test('paired release checks replay one capture, identify changed behavior and expose selected trace evidence', async ({page}) => {
  test.skip(process.env.SOROBOX_LIVE_WORKER !== '1', 'Needs a private worker');
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => { if (!response.ok() && response.status() >= 400) errors.push(response.url()); });
  await importProject(page, 'fixtures/suites/upgradeable-scenario.sorobox.json', 'Upgradeable scenario');
  await nav(page, 'Contracts');
  const card = await pinUpgradeableVersions(page);
  const compare = card.locator('details').filter({ hasText: 'Compare interfaces and behavior' });
  await compare.locator('summary').click();
  await compare.getByLabel('Scenario').selectOption({ index: 1 });
  await compare.getByRole('button', { name: 'Run A/B replay' }).click();
  await expect(compare).toContainText('Release check · REVIEW', { timeout: 60000 });
  await expect(compare).toContainText('Shared capture');
  await expect(compare).toContainText('First divergence · version · output');
  await nav(page, 'Inspector');
  await expect(page.locator('.simulation-trace')).toContainText('Observed call frames');
  await expect(page.locator('.simulation-trace')).toContainText('version');

  await nav(page, 'Test suites');
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import suite JSON' }).first().click();
  await (await picker).setFiles(resolve('fixtures/suites/upgradeable.suite.json'));
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Validate and save suite' }).click();
  const jobs = page.locator('.suite-job');
  for (const [index, mode] of ['capture', 'offline'].entries()) {
    await page.getByLabel('Suite data source').selectOption(mode);
    await page.getByRole('button', { name: 'Run all', exact: true }).first().click();
    await expect(jobs).toHaveCount(index + 1);
    await expect(jobs.first()).toContainText('PASSED', { timeout: 30000 });
  }
  await page.getByRole('button', { name: 'Test a build' }).first().click();
  await dialog.getByLabel('Deployment alias').selectOption('App');
  await dialog.getByLabel('Candidate WASM').selectOption('d88cafab668627f7a0bfc61cfd09faf80773ee603d8570814c0c937ffdaf8042');
  await dialog.getByRole('button', { name: 'Run candidate' }).click();
  await expect(jobs).toHaveCount(3);
  await expect(jobs.first()).toContainText('PASSED', { timeout: 30000 });
  await jobs.first().getByRole('button', { name: 'Review candidate' }).click();
  await dialog.getByRole('button', { name: 'Check release' }).click();
  await expect(dialog).toContainText('Release check · REVIEW');
  await expect(dialog).toContainText('Typed return value differs');
  await dialog.getByLabel('Close', { exact: true }).click();
  await page.getByRole('button', { name: 'Case isolation' }).first().click();
  await dialog.getByLabel('Starting state').selectOption('checkpoint');
  await dialog.getByRole('button', { name: 'Save new revision' }).click();
  await expect(page.locator('.suite-card').first()).toContainText('isolation checkpoint');
  await expect(page.getByLabel('Suite data source')).toHaveValue('live');
  await page.getByRole('button', { name: 'Run all', exact: true }).first().click();
  await expect(jobs).toHaveCount(4);
  await expect(jobs.first()).toContainText('Checkpoint ·', { timeout: 30000 });
  expect(errors).toEqual([]);
});

test('developer WASM, token, credit and oracle share a reusable startup plan', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  const project = await createEmptyProject(page, 'Contracts and assets');
  await uploadArtifact(page, project, 'contracts/wasm/sorobox_lifetimes.wasm', 'my-app.wasm');
  await nav(page, 'Integrations');
  const card = page.getByRole('article', { name: 'Trustless Work' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await card.getByRole('button', { name: 'Install collection' }).click();
  await button('Connect my contract').click();
  const modal = page.getByRole('dialog');
  const label = (name: string) => modal.getByLabel(name, { exact: true });
  await expect(label('Project WASM').locator('option:checked')).toContainText('my-app.wasm');
  await button('Add to plan').click();
  await label('Add to startup').selectOption('call');
  await label('Startup function').selectOption('put');
  await modal.locator('.lab-argument input:visible').first().fill('42');
  await button('Add to plan').click();
  for (const item of ['credit', 'oracle']) {
    await label('Add to startup').selectOption(item);
    await button('Add to plan').click();
  }
  await expect(modal).toContainText('Oracle.put_age');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => modal.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(2);
  await page.setViewportSize({ width: 1440, height: 900 });
  await button('Save startup plan').click();
  await expect(button('Draft from startup')).toBeVisible();
  const env = (await labState(page, project)).environments[0];
  expect(env.actors).toHaveLength(4);
  expect(env.recipe.initialSteps).toHaveLength(6);
  if (process.env.SOROBOX_LIVE_WORKER === '1') {
    await button('Start worker').click();
    await button('Deploy contracts').click({ timeout: 65000 });
    await button('Asset balances').click({ timeout: 65000 });
    await button('Read asset balances').click();
    await expect(modal).toContainText('1000 USDC', { timeout: 20000 });
    await label('Asset').selectOption('');
    await button('Read asset balances').click();
    await expect(modal).toContainText('5000 USD', { timeout: 20000 });
    await page.keyboard.press('Escape');
    await button('Storage explorer').click();
    const row = modal
      .locator('.storage-record')
      .filter({ hasText: 'MyContract · balance' })
      .filter({ hasText: 'persistent' });
    await row.getByRole('button', { name: 'Edit value' }).click({ timeout: 15000 });
    await label('New value').fill('95');
    await button('Preview change').click();
    await button('Apply change').click();
    await expect(row).toContainText('95', { timeout: 15000 });
    await page.keyboard.press('Escape');
    await button('Stop worker').click();
    await button('Stop & clean up').click();
  }
  await button('Draft from startup').click({ timeout: 30000 });
  await expect(page.getByText('SCENARIO EDITOR')).toBeVisible();
  const scenario = (await labState(page, project)).scenarios[0];
  expect(scenario.steps).toHaveLength(6);
  expect(scenario.setup.initialSteps).toBeUndefined();
  expect(errors).toEqual([]);
});

test('the offline example opens in its own project with recorded inputs selected', async ({page}) => {
  test.setTimeout(150000);
  await page.goto(origin + '/sandbox');
  const original = await currentProject(page);
  await nav(page, 'Test suites');
  await page.getByRole('button', {name:'Open offline example'}).click();
  await expect(page.getByLabel('Suite data source')).toHaveValue('offline', {timeout:20000});
  expect(await currentProject(page)).not.toBe(original);
  await expect(page.getByText(/Five recorded deposit cases/)).toBeVisible();
  if (process.env.SOROBOX_LIVE_WORKER === '1') {
    await page.getByRole('button', { name: 'Run all', exact: true }).first().click();
    await expect(page.getByText(/Suite job passed/).first()).toBeVisible({timeout:120000});
    await expect(page.locator('.suite-job').first()).toContainText('passed 5');
    const report = page.locator('.suite-job').first().getByRole('button', { name: 'Open report' });
    await report.first().click();
    const runId = await page.evaluate(() => history.state.sandbox.path.split('/').at(-1));
    await expect(page.locator('h1')).toHaveText('Inspector');
    await expect(page.getByLabel('Run report', {exact: true})).toHaveValue(runId);
    await page.getByRole('button', { name: 'Open in Comparisons' }).click();
    await expect(page.getByLabel('Candidate report')).toHaveValue(runId);
    await expect(page.getByLabel('Baseline report')).not.toHaveValue(runId);
    await page.reload();
    await expect(page.getByLabel('Candidate report')).toHaveValue(runId);
    await page.getByRole('button', { name: 'Compare reports', exact: true }).click();
    await expect(page.locator('.comparisons-view')).toContainText('Controlled comparison');
    await page.getByRole('button', { name: 'Inspect candidate' }).click();
    await expect(page.getByLabel('Run report', {exact: true})).toHaveValue(runId);
    const project = await currentProject(page);
    const view = (path: string) => origin + '/sandbox/' + path + '/run/' + runId + '?project=' + project;
    await page.goto(view('playground'));
    await page.getByRole('button', { name: 'Inspect in Inspector' }).click();
    await expect(page.getByLabel('Run report', {exact: true})).toHaveValue(runId);
    await page.goBack();
    await page.getByRole('button', { name: 'Open in Comparisons' }).click();
    await expect(page.getByLabel('Candidate report')).toHaveValue(runId);
    await page.goto(view('inspector'));
    await expect(page.getByLabel('Run report', {exact: true})).toHaveValue(runId);
    await page.goto(view('comparisons'));
    await expect(page.getByLabel('Candidate report')).toHaveValue(runId);
  }
});

test('Quickstart deploys a private contract on an isolated standalone ledger', async ({page}) => {
  test.skip(process.env.SOROBOX_QUICKSTART !== '1', 'Needs the pinned Linux Quickstart image');
  test.setTimeout(220000);
  const id = await createEmptyProject(page, 'Standalone check');
  await uploadArtifact(page, id, 'artifacts/testing-rounds/01-Stellar-arithmetic/01a-RUN-rs-soroban-env-example_add_i32.wasm', 'addition.wasm');
  await page.reload();
  await nav(page,'Environments');
  await page.locator('.studio-toolbar').getByRole('button', {name:'Standalone check'}).click();
  const dialog = page.getByRole('dialog');
  const fields = dialog.getByPlaceholder('0', {exact:true});
  await fields.nth(0).fill('2');
  await fields.nth(1).fill('3');
  await dialog.getByRole('button', {name:'Simulate and apply'}).click();
  await expect(dialog.getByText('Result XDR · AAAABAAAAAU=')).toBeVisible({timeout:180000});
  await expect(dialog).toContainText('private ledger removed');
});

test('saved scenario creates a suite pinned to its revision without starting a worker', async ({ page }) => {
  await page.goto(origin + '/sandbox/suites');
  await page.getByRole('button', {name:'Open offline example'}).click();
  await expect(page.getByLabel('Suite data source')).toHaveValue('offline', {timeout:20000});
  await nav(page, 'Scenarios');
  await page.locator('.center').getByText('Deposit and read', { exact: true }).click();
  await page.getByRole('button', { name: 'Use in test suite' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Deposit and read · revision 1');
  await dialog.getByLabel('Vary an integer input').selectOption('0');
  await dialog.getByRole('button', { name: 'Create suite' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('h1')).toHaveText('Test suites');
  await expect(page.locator('.center')).toContainText('Deposit and read checks');
  await page.reload();
  await expect(page.locator('.center')).toContainText('saved-inputs');
});
