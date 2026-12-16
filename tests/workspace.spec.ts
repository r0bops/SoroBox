import { test, expect } from '@playwright/test';

test('all 70 screens render locally, including every shared layer and icon', async ({page}) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('request', request => {
    if (new URL(request.url()).hostname !== '127.0.0.1') errors.push(request.url());
  });
  await page.goto('/');
  for (const [view, count] of Object.entries({workbench:40, desktop:30})) {
    for (let id=1; id<=count; id++) {
      await page.evaluate(hash => location.hash = hash, '#/' + view + '/' + id);
      const screen = page.locator('main.' + view + '[data-page="' + id + '"]');
      await expect(screen.locator('.content')).toBeVisible();
      await expect(screen.locator('template, i:not(:has(svg)), iframe')).toHaveCount(0);
      await expect(screen).toContainText('SoroBox');
    }
  }
  expect(errors).toEqual([]);
});

test('open steps, inspector, console, search and switch layouts', async ({page}) => {
  await page.goto('/');
  await page.getByText('Validate quote',{exact:true}).click();
  await expect(page.getByText('Step 04 evidence')).toBeVisible();
  await page.getByText('Raw XDR').click();
  await expect(page.getByText('Decoded arguments')).toBeVisible();
  await page.getByText('Console',{exact:true}).click();
  await expect(page.getByText('Completed',{exact:true})).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.getByPlaceholder('Find a contract, scenario or run').fill('Run #26');
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toContainText('Submission outcome pending');
  await page.getByRole('button',{name:'Protocol Lab',exact:true}).click();
  await page.getByRole('button',{name:/Desktop/}).click();
  await expect(page.locator('main.desktop')).toBeVisible();
  await page.getByRole('button',{name:'Contracts',exact:true}).click();
  await expect(page.getByText('WASM artifact').first()).toBeVisible();
  await page.getByText('Upload WASM').click();
  await expect(page.getByText('Drop a different file or browse')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('main')).toHaveAttribute('data-page','3');
});

test('edited inputs produce a separate local result on a narrow viewport', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  const slider = page.getByRole('slider');
  await slider.press('End');
  await expect(page.getByText('0.2500',{exact:true}).first()).toBeVisible();
  const run = page.getByText('Run scenario',{exact:true});
  await expect(run).toBeInViewport();
  await run.click();
  await expect(page.getByRole('dialog')).toContainText('FAIL');
  await page.getByRole('dialog').getByText('Run history').click();
  await expect(page.locator('.local-row')).toContainText('Local calculation');
  await page.reload();
  await expect(page.locator('.local-row')).toHaveCount(1);
});

test('inspect a local WASM, reject newer protocols and save metadata', async ({page}) => {
  await page.goto('/#/workbench/16');
  await page.getByText('Upload WASM',{exact:true}).click();
  async function load(protocol: number) {
    const name = Buffer.from('contractenvmetav0');
    const buffer = Buffer.from([0,97,115,109,1,0,0,0,0,13+name.length,name.length,...name,0,0,0,0,0,0,0,protocol,0,0,0,0]);
    const picker = page.waitForEvent('filechooser');
    await page.getByText('Choose file',{exact:true}).click();
    await (await picker).setFiles({ name:'fixture.wasm', mimeType:'application/wasm', buffer });
  }
  await load(28);
  await expect(page.getByRole('dialog')).toContainText('Upload rejected');
  await page.keyboard.press('Escape');
  await load(25);
  await page.getByText('Save to Contracts').click();
  await expect(page.locator('.local-row')).toContainText('fixture.wasm');
});

test('local CLI report never includes machine paths or full backend objects', async ({request}) => {
  const res = await request.get('/api/checkpoint');
  if (res.status() === 404) return;
  expect(res.ok()).toBeTruthy();
  const report = await res.json();
  expect(Object.keys(report).sort()).toEqual(['checks','disposition','finishedAt','hashes','runId']);
  expect(report.checks[0]).toHaveProperty('description');
  expect(JSON.stringify(report)).not.toContain('/home/');
});

test('create an ordered local scenario, run it, and reopen the saved copy', async ({page}) => {
  await page.goto('/#/workbench/30');
  const dialog = page.getByRole('dialog');
  await page.getByText('New scenario').click();
  await dialog.getByRole('textbox').fill('Smoke test');
  await dialog.getByText('Save').click();
  for (const [name, value] of [['statebox.set','42'],['statebox.add','8'],['assert.eq','50']]) {
    await dialog.getByText('Add step').click();
    await dialog.getByText(name).click();
    await dialog.getByRole('textbox').fill(value);
    await dialog.getByText('Save',{exact:true}).click();
  }
  await dialog.getByText('Run scenario').click();
  await expect(dialog).toContainText('assert.eq(50) → PASS');
  await page.reload();
  await page.locator('.local-row').filter({hasText:'Smoke test'}).click();
  await expect(dialog).toContainText('statebox.add(8)');
});
