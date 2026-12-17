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

test('live logs update, filter issues and copy only the visible run', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  let polls = 0;
  const first = { at: '2026-12-17T13:02:25Z', level: 'info', source: 'Runner', text: 'Starting workers' };
  const timeout = {
    at: '2026-12-17T13:03:08Z',
    level: 'error',
    source: 'Relay B',
    text: 'getLatestLedger · upstream fetch failed · 44231 ms',
  };
  await page.route('**/api/stage1', (route) => {
    const running = polls++ === 0;
    return route.fulfill({
      json: {
        enabled: true,
        run: {
          runId: 'run-logs',
          phase: 1,
          startedAt: first.at,
          status: running ? 'running' : 'fail',
          checks: [],
          receipts: [],
          logs: running ? [first] : [first, timeout],
        },
      },
    });
  });
  await page.goto('/#/new/stage1');
  const logs = page.getByRole('log');
  await expect(logs).toContainText('Starting workers');
  await expect(logs).toContainText('getLatestLedger');
  await page.getByRole('button', { name: 'Issues only' }).click();
  await expect(logs).not.toContainText(first.text);
  await page.getByRole('button', { name: 'Copy logs' }).click();
  await expect(page.getByText('Test logs copied')).toBeVisible();
  const pasted = await page.evaluate(() => navigator.clipboard.readText());
  expect(pasted).toContain('run-logs');
  expect(pasted).toContain('Relay B');
  expect(pasted).toContain('44231 ms');
  expect(pasted).not.toContain(first.text);
  await page.reload();
  await expect(logs).toContainText(timeout.text);
});
