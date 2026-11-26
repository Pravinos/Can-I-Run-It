const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true, args: ['--disable-background-networking']});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 860}});
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1:8000/');
    await page.getByRole('heading', {name: 'Can your PC run it?'}).waitFor();
    await page.getByRole('searchbox').fill('Cyberpunk 2077');
    const result = page.getByRole('list', {name: 'Game results'}).getByRole('link').first();
    await result.waitFor();
    await page.keyboard.press('ArrowDown');
    assert(await result.evaluate((element) => element === document.activeElement));
    await page.keyboard.press('Enter');
    await page.waitForURL('**/games/1091500');
    await page.getByRole('heading', {name: 'Cyberpunk 2077'}).waitFor();
    await page.locator('.fps-table tbody tr').last().waitFor();

    // Release the older request only after the newer result renders.
    let finishOld;
    let sawOld;
    let oldCompleted;
    const oldStarted = new Promise((resolve) => { sawOld = resolve; });
    const oldFinished = new Promise((resolve) => { oldCompleted = resolve; });
    await page.route('**/fps?resolution=*', async (route) => {
      const old = route.request().url().includes('1440p');
      if (old) {
        await new Promise((resolve) => { finishOld = resolve; sawOld(); });
      }
      await route.fulfill({json: [{preset: 'High', status: 'estimated', fps: old ? 66 : 34}]}).catch(() => {});
      if (old) oldCompleted();
    });
    await page.getByRole('radio', {name: '1080p'}).press('ArrowRight');
    await oldStarted;
    await page.getByRole('radio', {name: '1440p'}).press('ArrowRight');
    await page.getByText('34', {exact: true}).waitFor();
    finishOld();
    await oldFinished;
    assert.equal(await page.getByText('34', {exact: true}).count(), 1);
    assert.equal(await page.getByText('66', {exact: true}).count(), 0);

    await page.getByRole('link', {name: 'My PC', exact: true}).click();
    await page.getByRole('heading', {name: 'Detected hardware'}).waitFor();
    const adapters = await page.locator('#gpu-select option').count();
    assert(adapters > 1);
    assert.equal(await page.getByLabel('Evaluation GPU').inputValue(), '');
    await page.getByLabel('Evaluation GPU').selectOption({index: 1});
    await page.getByRole('button', {name: 'Save hardware'}).click();
    await page.getByText('Hardware settings saved.', {exact: false}).waitFor();
    await page.getByRole('button', {name: 'Rescan'}).click();
    await page.getByText('Hardware scan updated.', {exact: false}).waitFor();
    assert.notEqual(await page.getByLabel('Evaluation GPU').inputValue(), '');

    await page.setViewportSize({width: 390, height: 844});
    await page.goto('http://127.0.0.1:8000/games/1091500');
    await page.getByRole('heading', {name: 'Requirements', exact: true}).waitFor();
    const width = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert(width[0] <= width[1], 'Mobile viewport overflow');
    await page.getByRole('link', {name: 'Settings'}).click();
    await page.getByText('Offline mode', {exact: true}).waitFor();
    await page.getByRole('link', {name: 'Blender Open Data', exact: true}).waitFor();
    assert.deepEqual(errors, []);
    console.log('Browser workflow verified at 1280px and 390px. Detected ' + (adapters - 1) + ' GPUs.');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
