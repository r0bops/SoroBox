import { expect, test, type Page } from '@playwright/test';

const origin = 'http://127.0.0.1:5192';

type PackageCase = {
  id: string;
  name: string;
  project: string;
  scenario: string;
  steps: number;
  results: Record<string, string>;
  rejections: Record<string, number>;
};

const packages: PackageCase[] = [
  {
    id: 'blend',
    name: 'Blend',
    project: 'Live Blend',
    scenario: 'Blend local lending market',
    steps: 13,
    results: { debt_cleared: '0', health_after: '-100000' },
    rejections: { reject_unsafe_borrow: 1, reject_premature_liquidation: 2 },
  },
  {
    id: 'soroswap',
    name: 'Soroswap',
    project: 'Live Soroswap',
    scenario: 'Soroswap local pool',
    steps: 14,
    results: { reserve_b_after_swap: '1905', shares_final: '1500' },
    rejections: { reject_slippage: 1 },
  },
  {
    id: 'aquarius',
    name: 'Aquarius',
    project: 'Live Aquarius',
    scenario: 'Aquarius local pool',
    steps: 13,
    results: { shares_final: '4000' },
    rejections: { reject_excess_slippage: 1, reject_invalid_withdrawal: 2 },
  },
  {
    id: 'defindex',
    name: 'DeFindex',
    project: 'Live DeFindex',
    scenario: 'DeFindex local vault',
    steps: 12,
    results: { assets_after_redeem: '450', shares_after_redeem: '500' },
    rejections: { reject_unauthorized_allocation: 1, reject_excess_redeem: 2 },
  },
  {
    id: 'openzeppelin',
    name: 'OpenZeppelin',
    project: 'Live OpenZeppelin',
    scenario: 'Upgradeable contract fixture',
    steps: 6,
    results: { version_after_upgrade: '2', state_preserved: '5' },
    rejections: { reject_unauthorized_upgrade: 1 },
  },
  {
    id: 'stellar-asset-contracts',
    name: 'Stellar Asset Contracts',
    project: 'Live Asset Controls',
    scenario: 'Stellar asset controls',
    steps: 16,
    results: { alice_after_transfer: '300', bob_after_transfer: '100' },
    rejections: {
      reject_missing_trustline_mint: 1,
      reject_limit_exceeded: 3,
      reject_unauthorized_transfer: 2,
      reject_missing_trustline_transfer: 1,
    },
  },
];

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
  return project as string;
}

test.describe('new bundled collections on private workers', () => {
  test.skip(process.env.SOROBOX_LIVE_WORKER !== '1', 'Needs a private worker');

  for (const pkg of packages) {
    test(`${pkg.name} installs its bundled collection and passes its preset privately`, async ({ page }) => {
      test.setTimeout(180000);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('requestfailed', (request) => errors.push(request.url()));
      page.on('response', (response) => {
        if (response.status() >= 400) errors.push(response.url());
      });

      const project = await newProject(page, pkg.project);
      const headers = { 'X-SoroBox-Project': project };
      const labUrl = origin + '/api/playground/lab';
      const state = async () => (await page.request.get(labUrl, { headers })).json();
      try {
        const bundledCard = page.getByRole('article', { name: pkg.name, exact: true });
        await expect(bundledCard).toContainText('v1.0.0');
        await bundledCard.getByRole('button', { name: 'Install collection', exact: true }).click();
        const launch = bundledCard.getByRole('button', { name: 'Create scenario' });
        await expect(launch).toBeVisible();
        await launch.click();
        await expect(page.getByText('SCENARIO EDITOR')).toBeVisible();

        const prepared = await state();
        expect(prepared.live).toEqual([]);
        const scenario = prepared.scenarios.find((item: { name: string }) => item.name === pkg.scenario);
        expect(scenario, 'saved scenario from installed collection').toBeTruthy();
        expect(scenario.metadata.collectionId).toBe(pkg.id);
        expect(scenario.metadata.collectionVersion).toBe('1.0.0');
        expect(scenario.steps).toHaveLength(pkg.steps);

        await page.getByRole('button', { name: 'Run all', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Run all privately' }).click();
        await expect(page.getByText(/PASSED/).first()).toBeVisible({ timeout: 90000 });

        const after = await state();
        expect(after.live).toEqual([]);
        expect(after.history).toHaveLength(1);
        const reportResponse = await page.request.get(labUrl + '/' + after.history[0].id, { headers });
        expect(reportResponse.ok()).toBe(true);
        const { run } = await reportResponse.json();
        expect(run.state).toBe('passed');
        expect(run.error).toBeUndefined();
        expect(run.cleanup).toBe('Complete');
        expect(run.scenario.name).toBe(pkg.scenario);
        expect(run.entries).toHaveLength(pkg.steps);
        const byId = new Map((run.entries as Array<Record<string, any>>).map((entry) => [entry.step.id, entry]));
        for (const [step, expected] of Object.entries(pkg.results)) {
          const entry = byId.get(step);
          expect(entry, `step ${step}`).toBeTruthy();
          expect(entry!.error).toBeUndefined();
          expect(String(entry!.result?.value)).toBe(expected);
        }
        for (const [step, code] of Object.entries(pkg.rejections)) {
          const entry = byId.get(step);
          expect(entry, `step ${step}`).toBeTruthy();
          expect(entry!.error).toBeUndefined();
          expect(entry!.rejected).toBe(true);
          expect(entry!.expectedErrorMatched?.code).toBe(code);
        }
      } finally {
        const view = await state();
        for (const run of view.live ?? []) {
          await page.request.post(labUrl, {
            headers: { ...headers, Origin: origin, 'X-SoroBox-Session': view.csrf },
            data: { action: 'stop', id: run.id, requestId: crypto.randomUUID() },
          });
        }
        if (view.live?.length)
          await expect.poll(async () => (await state()).live.length, { timeout: 60000 }).toBe(0);
      }
      expect(errors).toEqual([]);
    });
  }
});
