import { expect, test } from '@playwright/test';
import { guides } from '../web/docs-content';

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test('documentation navigation, keyboard search and commands at ' + width, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-write', 'clipboard-read']);
    await page.setViewportSize({ width, height });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.url());
    });
    for (const guide of guides) {
      const path = guide.slug ? '/docs/' + guide.slug : '/docs';
      expect((await page.goto(path))?.status()).toBe(200);
      await expect(page.locator('h1')).toHaveText(guide.title);
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    if (width === 390) await page.getByRole('button', { name: 'Guides', exact: true }).click();
    await page.locator('#doc-guide a[href="/docs/installation"]').click();
    await page.getByRole('button', { name: 'Copy', exact: true }).first().click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('npm');
    await page.keyboard.press('Control+k');
    await page.getByRole('searchbox').fill('getLatestLedger');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/docs/troubleshooting#timeouts');
    expect(errors).toEqual([]);
  });
