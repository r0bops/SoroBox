import { expect, test } from '@playwright/test';

test('appearance follows the chosen theme across layouts, dialogs and reloads', async ({ page }) => {
  await page.goto('/#/new/overview');
  const control = page.getByRole('switch', { name: 'Dark mode' });
  const mark = page.locator('.brand-mark');
  const checkTheme = async (mode: 'dark' | 'light') => {
    await expect(control).toHaveAttribute('aria-checked', String(mode === 'dark'));
    await expect(page.locator('html')).toHaveCSS('color-scheme', mode);
    await expect(mark).toHaveAttribute('src', new RegExp('sorobox-' + mode + '\\.png$'));
    const source = await mark.evaluate((el: HTMLImageElement) => el.src);
    await expect(page.locator('link[rel="icon"]')).toHaveJSProperty('href', source);
    await mark.evaluate((el: HTMLImageElement) => el.decode());
  };
  await checkTheme('dark');
  await control.press('Space');
  await checkTheme('light');
  await page.reload();
  await checkTheme('light');
  await page.getByRole('button', { name: 'Untitled workspace' }).click();
  await expect(page.getByRole('dialog')).toHaveCSS('color-scheme', 'light');
  await page.getByRole('dialog').getByText('Desktop').click();
  await expect(page.locator('main.desktop')).toBeVisible();
  await control.click();
  await checkTheme('dark');
  await page.reload();
  await expect(page.locator('main.desktop')).toBeVisible();
  await checkTheme('dark');
  await expect(page.locator('.summary small')).toHaveText(Array(6).fill('0'));
});
