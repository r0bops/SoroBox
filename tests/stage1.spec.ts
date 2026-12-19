import { expect, test } from '@playwright/test';

test('all nine Stage 1 steps fit on a phone in both layouts', async ({ page }) => {
  for (const layout of ['new', 'desktop']) {
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/sandbox#/' + layout + '/stage1');
      await expect(page).toHaveURL('/demo/playground/stage1');
      const steps = page.locator('.stage-sequence button');
      await expect(steps).toHaveCount(9);
      await expect(page.getByText(/Reading local results/)).toHaveCount(0);
      for (const step of await steps.all()) {
        const bounds = (await step.boundingBox())!;
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
        expect(await step.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      }
      await steps.nth(3).click();
      await expect(page.locator('.stage-detail h2')).toHaveText('Simulate a write');
    }
  }
});

test('ordinary preview is read-only and opening Stage 1 never seeds the workspace', async ({
  page,
  request,
}) => {
  expect((await request.post('/api/stage1')).status()).toBe(405);
  await page.goto('/demo');
  await page.getByRole('link', { name: 'Open Statebox tests' }).click();
  await expect(page).toHaveURL('/demo/playground/stage1');
  await expect(page.getByRole('button', { name: 'Test private sandbox' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByText(/Read-only view/)).toBeVisible();
  await expect(page.locator('.stage-sequence button')).toHaveCount(9);
  await expect(page.getByRole('button', { name: /Run again|Run Stage 1/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Exit demo' }).click();
  await expect(page).toHaveURL('/sandbox');
  await expect(page.locator('.summary small')).toHaveText(Array(7).fill('0'));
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
  await page.goto('/demo/playground/stage1');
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
  await page.goto('/demo/playground/stage1');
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
  await page.goto('/demo/playground/stage1');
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

test('manual creation starts empty and only the run button executes the next step', async ({ page }) => {
  const actions: string[] = [];
  let run: Record<string, unknown> | null = null;
  await page.route('**/api/stage1', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { enabled: true, run } });
    const headers = request.headers();
    const action = headers['x-sorobox-action'];
    actions.push(action);
    if (action === 'manual') {
      run = {
        runId: 'session',
        manual: { setValue: headers['x-sorobox-set'], addValue: headers['x-sorobox-add'] },
        phase: 0,
        nextPhase: 0,
        checks: [],
        receipts: [],
        startedAt: new Date().toISOString(),
        status: 'running',
      };
    } else {
      expect(headers['x-sorobox-run']).toBe('session');
      expect(headers['x-sorobox-phase']).toBe(String(run!.nextPhase));
      if (action === 'advance') {
        run!.nextPhase = 1;
        run!.checks = [
          { id: 'runtime.node', description: 'Node version confirmed', pass: true, readings: {} },
        ];
      } else {
        run!.status = 'stopped';
        delete run!.nextPhase;
      }
    }
    return route.fulfill({ status: 202, json: {} });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/demo/playground/stage1');
  await page.getByText('New manual run').click();
  await expect(page.getByRole('dialog')).toContainText('No XLM or real money moves');
  await expect(page.getByLabel('Set value')).toHaveAccessibleDescription(/Replaces the number/);
  await expect(page.getByLabel('Add amount')).toHaveAccessibleDescription(/Increases the stored number/);
  const guide = page.getByText('How the 9 steps work');
  await guide.click();
  const examples = page.locator('.manual-guide li');
  await expect(examples).toHaveCount(9);
  await expect(examples.nth(4)).toContainText('50 (42 + 8)');
  await page.getByLabel('Set value').fill('18446744073709551615');
  await page.getByText('Create manual run').click();
  await expect(page.getByRole('alert')).toContainText('at most');
  await page.getByLabel('Set value').fill('17');
  await page.getByLabel('Add amount').fill('5');
  await expect(page.locator('.manual-preview')).toContainText('0 → 17 → 22 → 0');
  await expect(examples.nth(3)).toContainText('simulating set(17)');
  await expect(examples.nth(4)).toContainText('22 (17 + 5)');
  await guide.click();
  await page.getByText('Create manual run').click();
  await expect(page.locator('.stage-info')).toContainText('0 checks');
  const expected = [
    'Protocol 28',
    'Docker container',
    'two private receipts',
    'simulating set(17)',
    '22 (17 + 5)',
    'Worker A should read 22',
    'return to 0 from 22',
    'deny writes through the relay',
    'startup failure is intentional',
  ];
  for (const [index, text] of expected.entries()) {
    if (index) await page.getByText('View next').click();
    await expect(page.locator('.stage-expected')).toContainText(text);
    await expect(page.locator('.stage-check, .stage-value')).toHaveCount(0);
  }
  expect(actions).toEqual(['manual']);
  await page.getByText('Run 01 · Preflight').click();
  await expect(page.locator('.stage-detail')).toContainText('Node version confirmed');
  await page.reload();
  await expect(page.getByText('Run 02 · Start workers')).toBeVisible();
  await expect(page.locator('.stage-notice')).toContainText('A = 22, B = 0');
  await expect(page.locator('.stage-info')).toContainText('Paused');
  await page.getByText('Stop & clean up').click();
  await expect(page.locator('.stage-info')).toContainText('Stopped');
  expect(actions).toEqual(['manual', 'advance', 'stop']);
});

test('Statebox tests and CLI reports are absent from personal projects, including search', async ({
  page,
}) => {
  await page.goto('/sandbox/settings');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  await expect(page.getByText(/Stage 1|Checkpoint 1|Test private sandbox/i)).toHaveCount(0);
  for (const name of ['Search workspace', 'Local workspace', 'Help']) {
    await page.getByRole('button', { name, exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toContainText(/Stage 1|Checkpoint 1|Test private sandbox/i);
    await dialog.getByLabel('Close').click();
  }
  await page.goto('/sandbox#/new/stage1');
  await expect(page).toHaveURL('/demo/playground/stage1');
  await expect(page.locator('.stage-sequence button')).toHaveCount(9);
});
