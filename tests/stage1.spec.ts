import { expect, test } from '@playwright/test';

test('ordinary preview is read-only and opening Stage 1 never seeds the workspace', async ({
  page,
  request,
}) => {
  expect((await request.post('/api/stage1')).status()).toBe(405);
  await page.goto('/#/new/overview');
  await page.getByRole('button', { name: 'Test private sandbox' }).click();
  await expect(page.getByText(/Read-only view/)).toBeVisible();
  await expect(page.locator('.stage-sequence button')).toHaveCount(9);
  await expect(page.getByRole('button', { name: /Run again|Run Stage 1/ })).toHaveCount(0);
  await page.getByRole('navigation').getByRole('button', { name: 'Overview' }).click();
  await expect(page.locator('.summary small')).toHaveText(Array(6).fill('0'));
});

test('a stopped run stays separate from older successful readings and receipts', async ({ page }) => {
  const run = {
    runId: 'latest',
    startedAt: '2026-12-17T12:00:00Z',
    phase: 1,
    status: 'fail',
    checks: [],
    receipts: [],
    message: 'Worker startup failed.',
  };
  const lastPassed = {
    ...run,
    status: 'pass',
    runId: 'earlier',
    message: undefined,
    checks: [
      {
        id: 'isolation.second_worker',
        description: 'State remains isolated',
        pass: true,
        readings: { 'Worker A': '50', 'Worker B': '0' },
      },
    ],
    receipts: [{ worker: 'A', action: 'apply set(42)', hash: 'a'.repeat(64) }],
  };
  await page.route('**/api/stage1', (route) => route.fulfill({ json: { enabled: true, run, lastPassed } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/new/stage1');
  await expect(page.locator('.stage-detail h2')).toHaveText('Start workers');
  await expect(page.locator('.stage-inspector')).toContainText('stopped');
  await page.getByText('Review last pass').click();
  await page.getByRole('button', { name: /Compare workers/ }).click();
  await expect(page.locator('.stage-value code')).toHaveText(['50', '0']);
  await page.getByText('Previous', { exact: true }).click();
  await expect(page.locator('.stage-inspector')).toContainText('a'.repeat(64));
  await page.getByText('Back to latest').click();
  await expect(page.locator('.stage-info')).toContainText('latest');
  await expect(page.locator('.stage-inspector')).not.toContainText('a'.repeat(64));
  await page.getByText('Run again').click();
  await page.getByText('Cancel', { exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
});

test('an empty machine offers a test without displaying sample results', async ({ page }) => {
  await page.route('**/api/stage1', (route) => route.fulfill({ json: { enabled: true, run: null } }));
  await page.goto('/#/new/stage1');
  await expect(page.getByText('Run Stage 1', { exact: true })).toBeVisible();
  await expect(page.locator('.stage-sequence small')).toHaveText(Array(9).fill('—'));
  await page.getByText('Next step').click();
  await expect(page.locator('.stage-detail h2')).toHaveText('Start workers');
});
