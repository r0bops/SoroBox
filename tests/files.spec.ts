import { test, expect, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const filesPath = '/sandbox/files';
async function upload(page: Page, paths: string[]) {
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Upload files' }).click(),
  ]);
  expect(picker.isMultiple()).toBe(true);
  await picker.setFiles(paths);
}
async function downloadBackup(page: Page, include: boolean) {
  await page.locator('header .menu').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Export project').click();
  const files = dialog.getByLabel(/Include local files/);
  await expect(files).not.toBeChecked();
  if (include) await files.check();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByText('Download project').click(),
  ]);
  await expect(dialog).toHaveAccessibleName('Project exported');
  await dialog.getByLabel('Close', { exact: true }).click();
  return JSON.parse(await readFile(await download.path(), 'utf8'));
}

test('local copies survive loss of the original and support preview, download, rename and removal', async ({
  page,
}) => {
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-files-'));
  const source = join(dir, 'notes.html');
  const text = '<img src="never-load" onerror="alert(1)">\nHello ✓';
  const errors: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET' || request.url().includes('never-load')) errors.push(request.url());
  });
  await page.goto(filesPath);
  const list = page.locator('.files-list');
  const dialog = page.getByRole('dialog');
  try {
    await writeFile(source, text);
    await upload(page, [source, resolve('artifacts/playground/is_above.wasm')]);
    await expect(list.locator('.file-row')).toHaveCount(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  await page.reload();
  await page.getByLabel('Find a file').fill('notes');
  await expect(list.locator('.file-row')).toHaveCount(1);
  await list.getByText('notes.html').click();
  await expect(dialog.locator('pre')).toHaveText(text);
  await expect(dialog.locator('img')).toHaveCount(0);
  const rect = (await dialog.boundingBox())!;
  const x = rect.x + rect.width - 4;
  const y = rect.y + rect.height - 4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 40, { steps: 8 });
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  const resized = (await dialog.boundingBox())!;
  expect(resized.width).toBeGreaterThan(rect.width);
  await dialog.getByRole('button', { name: 'Maximize window' }).click();
  await expect(dialog).toHaveClass(/maximized/);
  await dialog.getByRole('button', { name: 'Restore window' }).click();
  expect((await dialog.boundingBox())!.width).toBe(resized.width);
  await page.mouse.click(1, 1);
  await expect(dialog).not.toBeVisible();
  await list.getByText('notes.html').click();
  await dialog.getByText('Rename').click();
  await dialog.getByLabel('File name').fill('updated.md');
  await dialog.getByText('Save name').click();
  await expect(list.getByText('updated.md')).toBeVisible();
  const nav = page.getByRole('navigation');
  await nav.getByRole('button', { name: 'Expand files' }).click();
  await nav.getByText('updated.md').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('updated.md');
  expect(await readFile(await download.path(), 'utf8')).toBe(text);
  await dialog.getByText('Remove', { exact: true }).click();
  await dialog.getByText('Remove file', { exact: true }).click();
  await expect(list.getByText('updated.md')).toHaveCount(0);
  await list.getByText('is_above.wasm').click();
  await dialog.getByRole('button', { name: 'Use as contract' }).click();
  await expect(dialog).toContainText('is_above');
  expect(errors).toEqual([]);
});

for (const host of ['', 'http://127.0.0.1:5192']) {
  test(`project backups keep files optional, validated and isolated in ${host ? 'private playground' : 'preview'}`, async ({
    page,
    browser,
  }) => {
    await page.goto(host + filesPath, { waitUntil: 'networkidle' });
    await expect(page.locator('.files-drop')).toBeVisible();
    await page.evaluate(() => {
      const t = new DataTransfer();
      t.items.add(new File([new Uint8Array([0, 1, 2, 255])], 'sample.bin'));
      t.items.add(new File(['hello'], 'hello.txt'));
      document
        .querySelector('.files-drop')!
        .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: t }));
    });
    await expect(page.locator('.file-row')).toHaveCount(2);
    const excluded = await downloadBackup(page, false);
    expect(excluded.files).toBeUndefined();
    const bundle = await downloadBackup(page, true);
    expect(bundle.files).toHaveLength(2);
    await page.goto(host + '/demo/playground/files');
    await expect(page.getByText('No files yet')).toBeVisible();
    const recipient = await browser.newPage();
    try {
      const requests: string[] = [];
      recipient.on('request', (r) => {
        if (r.method() === 'POST' && r.url().endsWith('/api/playground/projects'))
          requests.push(r.postData() ?? '');
      });
      await recipient.goto(new URL('/sandbox', page.url()).href, { waitUntil: 'networkidle' });
      const dialog = recipient.getByRole('dialog');
      const choose = async (data: unknown) => {
        await recipient.locator('header .menu').click();
        await dialog.getByText('Import project').click();
        await dialog.getByLabel('Project file').setInputFiles({
          name: 'backup.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(data)),
        });
      };
      const bad = structuredClone(bundle);
      bad.files[0].base64 = 'AAAA';
      await choose(bad);
      await dialog.getByText('Restore as new project').click();
      await expect(dialog.getByRole('alert')).toContainText('Damaged file');
      expect(requests).toHaveLength(0);
      await dialog.getByLabel('Close', { exact: true }).click();
      await choose(bundle);
      await dialog.getByText('Restore as new project').click();
      await expect(dialog).not.toBeVisible();
      await expect(recipient).toHaveURL(/\/sandbox$/);
      expect(requests).toHaveLength(host ? 1 : 0);
      for (const body of requests) {
        expect(JSON.parse(body).files).toBeUndefined();
        expect(body).not.toContain('sample.bin');
      }
      await recipient.getByRole('navigation').getByRole('button', { name: 'Files', exact: true }).click();
      await expect(recipient.locator('.file-row')).toHaveCount(2);
      await recipient.getByText('sample.bin', { exact: true }).click();
      const [download] = await Promise.all([
        recipient.waitForEvent('download'),
        dialog.getByRole('button', { name: 'Download', exact: true }).click(),
      ]);
      expect(await readFile(await download.path())).toEqual(Buffer.from([0, 1, 2, 255]));
      await recipient.goto(new URL(filesPath, page.url()).href);
      await expect(recipient.getByText('No files yet')).toBeVisible();
    } finally {
      await recipient.close();
    }
  });
}

test('settings handle system theme, layout, sidebar and local file management on both screens', async ({
  page,
}) => {
  await page.goto('/sandbox');
  await expect(page.locator('.overview')).toBeVisible();
  await page.keyboard.press('Control+,');
  const settings = page.locator('.settings-view');
  await settings.getByRole('button', { name: 'System' }).click();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
  }
  await settings.getByRole('button', { name: 'Desktop' }).click();
  await settings.getByRole('button', { name: 'Icons only' }).click();
  await page.reload();
  await expect(page.locator('.desktop.collapsed .settings-view')).toBeVisible();
  await expect(settings.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = () => page.locator('.center').evaluate((e) => e.scrollWidth <= e.clientWidth);
  expect(await fits()).toBe(true);
  await settings.getByText('Manage files').click();
  await expect(page.getByText('No files yet')).toBeVisible();
  expect(await fits()).toBe(true);
});
