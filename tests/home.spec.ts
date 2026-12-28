import { expect, test } from '@playwright/test';

test('the home page explains the sandbox without loading workspace data', async ({ page }) => {
  const api: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) api.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Turn a failed Stellar transaction into a test that proves your fix works.');
  await expect(page.locator('.hero p')).toContainText('reproduce it privately with captured reads');
  await expect(page.locator('.hero p')).toContainText('one testnet Soroban call that trapped or exceeded its resource limit');
  await expect(page.locator('#features h2')).toHaveText([
    'Reproduce from a TX hash', 'Prove the fix with two WASMs', 'Export runnable CI fixtures',
  ]);
  await expect(page.getByRole('link', {name:'Failed TX → Proven Fix'})).toHaveAttribute('href','/sandbox?flow=failed-tx');
  await expect(page.locator('#demo, #workflow')).toHaveCount(0);
  const tools = page.getByRole('region', { name: 'Explore the workspace' });
  await expect(tools.getByRole('link')).toHaveCount(10);
  await expect(tools.getByRole('link', { name: 'Explore demos' })).toHaveAttribute('href', '/demo');
  await expect(tools.getByRole('link', { name: 'Inspector' })).toHaveAttribute('href', '/sandbox/inspector');
  await expect(page.getByRole('link', { name: 'Docs' })).toHaveAttribute('href', '/docs');
  await page.getByText('Can a test move real funds?').click();
  await expect(page.locator('details[open] p')).toBeVisible();
  await page.getByRole('link', { name: 'How it works' }).click();
  await page.getByRole('button', { name: /Preview a change/ }).click();
  await expect(page.locator('#example-output')).toContainText('Simulate add(5) → 5');
  await page.getByRole('button', { name: /Apply and verify/ }).click();
  await expect(page.locator('#example-output')).toContainText('Assert get() == 5 → passed');
  await page.getByRole('link', { name: 'SoroBox home' }).click();
  await expect(page).toHaveURL('/');
  expect(api).toEqual([]);
  await page.getByRole('switch').click();
  await page.locator('.hero').getByRole('link', { name: 'Open sandbox' }).click();
  await expect(page).toHaveURL('/sandbox');
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Contracts', exact: true }).first().click();
  await expect(page).toHaveURL('/sandbox');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contracts');
  await page.getByRole('link', { name: 'SoroBox home' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test('both landing downloads open GitHub Releases at ' + viewport.width, async ({ page }) => {
    const releases = 'https://github.com/r0bops/SoroBox/releases';
    await page.setViewportSize(viewport);
    await page.route(releases, route => route.fulfill({ contentType: 'text/html', body: 'Releases' }));
    for (const section of ['.hero', '#site-nav']) {
      await page.goto('/');
      if (section === '#site-nav' && viewport.width < 900)
        await page.getByRole('button', { name: 'Menu' }).click();
      const link = page.locator(section).getByRole('link', { name: 'Download', exact: true });
      await expect(link).toHaveAttribute('href', releases);
      await link.click();
      await expect(page).toHaveURL(releases);
    }
  });
}

test('unknown paths and workspace fragments show a recoverable 404 without rewriting the link', async ({
  page,
}) => {
  for (const path of [
    '/nope',
    '/docs/unknown',
    '/sandbox/nope',
    '/sandbox/contracts/extra',
    '/sandbox/playground/run',
    '/sandbox/playground/edit/abc/extra',
    '/demo/playground/nope',
    '/sandbox#/new/nope',
    '/sandbox#/new/playground/nope',
    '/sandbox#/new/contracts/nope',
  ]) {
    const response = await page.goto(path);
    if (!path.includes('#')) expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page).toHaveURL(path);
    await page.getByRole('link', { name: 'Open overview' }).click();
    await expect(page.locator('.overview')).toBeVisible();
  }
});

test('old workspace bookmarks retain layout, query and destination', async ({ page }) => {
  await page.goto('/?from=bookmark#/desktop/stage1');
  await expect(page).toHaveURL('/demo/playground/stage1?from=bookmark');
  await expect(page.locator('.desktop h1')).toContainText('Stage 1');
  await page.goto('/sandbox/#/new/contracts');
  await expect(page).toHaveURL('/sandbox');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Contracts');
});

test('mobile navigation links to the walkthrough and opens the local playground workspace', async ({
  page,
}) => {
  const origin = 'http://127.0.0.1:5192';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/');
  const menu = page.getByRole('button', { name: 'Menu' });
  await menu.click();
  await page.getByRole('link', { name: 'How it works' }).click();
  await expect(page).toHaveURL(origin + '/demo#workflow');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#workflow')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.locator('footer').getByRole('link', { name: 'Open sandbox' }).click();
  await expect(page).toHaveURL(origin + '/sandbox');
  await expect(page.locator('footer')).toContainText('Private playground');
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test('both private demo captures load cleanly at ' + viewport.width, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('requestfailed', (request) => errors.push(request.url()));
    page.on('response', (response) => {
      if (response.status() >= 400) errors.push(response.url());
    });
    await page.setViewportSize(viewport);
    for (const origin of ['', 'http://127.0.0.1:5192']) {
      await page.goto(origin + '/demo');
      await expect(page.locator('.demo-links a')).toHaveText(['Failed TX → Proven Fix', 'Explore the sandbox ↗']);
      await page.locator('#demo').scrollIntoViewIfNeeded();
      for (const [name, id, text] of [
        ['Trustless Work Escrow', 'trustless-work-escrow', '975 USDC'],
        ['Reflector Oracle', 'reflector-oracle', '901 seconds'],
      ]) {
        const tab = page.getByRole('tab', { name });
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
        const panel = page.getByRole('tabpanel', { name });
        await expect(panel).toContainText(text);
        await expect(panel.getByRole('link')).toHaveAttribute('href', '/demo/playground?preset=' + id);
        await expect(panel.getByRole('listitem')).toHaveCount(3);
        const shot = page.locator('#demo-shot img');
        await shot.scrollIntoViewIfNeeded();
        await expect(shot).toHaveAttribute('src', '/demo/' + id + '.png');
        await shot.evaluate((image: HTMLImageElement) => image.decode());
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
      }
      await page.getByRole('tab', { name: 'Reflector Oracle' }).press('ArrowLeft');
      await expect(page.getByRole('tab', { name: 'Trustless Work Escrow' })).toBeFocused();
      await page.locator('#demo-shot img').evaluate((image: HTMLImageElement) => image.decode());
    }
    expect(errors).toEqual([]);
  });
}

test('old demo links open the separate demo library', async ({ page }) => {
  await page.goto('/#demo');
  await expect(page).toHaveURL('/demo');
  await expect(page.getByRole('tablist')).toBeVisible();
  await page.goto('/#workflow');
  await expect(page).toHaveURL('/demo#workflow');
  await expect(page.locator('#workflow')).toBeInViewport();
});

test('demo navigation keeps presets and browser data out of personal projects', async ({ page }) => {
  const origin = 'http://127.0.0.1:5192';
  await page.goto(origin + '/demo');
  await page.getByRole('tab', { name: 'Reflector Oracle' }).click();
  await page.getByRole('link', { name: 'Open demo playground' }).click();
  await expect(page.getByLabel('Preset', { exact: true })).toHaveValue('reflector-oracle');
  await expect(page.getByRole('button', { name: 'Demo workspace' })).toBeVisible();
  await page.getByRole('navigation').getByRole('button', { name: 'Scenarios', exact: true }).click();
  await page.getByText('New calculation').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Isolated calculation');
  await dialog.getByText('Save', { exact: true }).click();
  await dialog.getByText('Save and close').click();
  await expect(page.getByRole('region', { name: 'Local tools' })).toContainText('Isolated calculation');
  await page.getByRole('button', { name: 'Exit demo' }).click();
  await expect(page).toHaveURL(origin + '/sandbox');
  const nav = page.getByRole('navigation');
  await nav.getByRole('button', { name: 'Scenarios', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Local tools' })).not.toContainText('Isolated calculation');
  await nav.getByRole('button', { name: 'Playground', exact: true }).click();
  await expect(page.getByText('PRIVATE SETUP', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Preset', { exact: true })).toHaveCount(0);
});

test('a single sandbox URL preserves the project across navigation, browser history and reload', async ({
  page,
}) => {
  const query = '?project=00000000-0000-4000-8000-000000000001';
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('requestfailed', (r) => errors.push(r.url()));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  await page.goto('/sandbox' + query + '#/new/overview');
  await expect(page).toHaveURL('/sandbox');
  const nav = page.getByRole('navigation');
  const go = (name: string) => nav.getByRole('button', { name, exact: true }).click();
  await go('Files');
  await expect(page.locator('.files-view')).toBeVisible();
  await expect(page).toHaveURL('/sandbox');
  await go('Settings');
  await expect(page.locator('.settings-view')).toBeVisible();
  await expect(page).toHaveURL('/sandbox');
  await page.goBack();
  await expect(page.locator('.files-view')).toBeVisible();
  await page.goForward();
  await expect(page.locator('.settings-view')).toBeVisible();
  await page.reload();
  await expect(page.locator('.settings-view')).toBeVisible();
  expect(await page.evaluate(() => history.state.sandbox.project)).toBe(query.slice(9));
  const fresh = await page.context().newPage();
  await fresh.goto(page.url());
  await expect(fresh.locator('.overview')).toBeVisible();
  expect(await fresh.evaluate(() => history.state?.sandbox?.project)).toBeFalsy();
  await fresh.close();
  await go('Overview');
  await expect(page).toHaveURL('/sandbox');
  expect(errors).toEqual([]);
});

test('clean links and old run, setup and demo bookmarks use the same workspace routes', async ({ page }) => {
  for (const [original, canonical, destination] of [
    ['/sandbox#/new/overview', '/sandbox'],
    ['/sandbox/overview', '/sandbox'],
    ['/#/new/playground/run/test-id', '/sandbox', 'playground/run/test-id'],
    ['/sandbox#/workbench/playground/setup/art_123', '/sandbox', 'playground/setup/art_123'],
    ['/sandbox/stage1', '/demo/playground/stage1'],
    ['/demo/playground#/new/playground/edit/test-id', '/demo/playground/edit/test-id'],
    ['/demo/playground#/new/files', '/demo/playground/files'],
    ['/sandbox/settings/', '/sandbox', 'settings'],
  ]) {
    await page.goto(original);
    await expect(page).toHaveURL(canonical);
    if (destination) expect(await page.evaluate(() => history.state.sandbox.path)).toBe(destination);
    await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
  }
});

test('hosted workspace links and local routes agree on valid report paths', async ({ request }) => {
  const { readFile } = await import('node:fs/promises');
  const { routes } = JSON.parse(await readFile('vercel.json', 'utf8'));
  for (const [path, expected] of [
    ['/sandbox/contracts/versions/all', 200],
    ['/sandbox/inspector/run/test-id', 200],
    ['/sandbox/comparisons/archive/3', 200],
    ['/sandbox/inspector/proof/' + 'a'.repeat(64), 200],
    ['/demo/playground/comparisons/run/test-id', 200],
    ['/sandbox/inspector/run', 404],
    ['/sandbox/comparisons/archive/not-a-number', 404],
    ['/sandbox/inspector/proof/short', 404],
  ] as const) {
    const route = routes.find((r: { src?: string }) => r.src && new RegExp(r.src).test(path));
    expect(route?.dest, path).toBe('/index.html');
    expect(route.status ?? 200, path).toBe(expected);
    expect((await request.get(path)).status(), path).toBe(expected);
  }
});
