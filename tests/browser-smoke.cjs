const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true, args: ['--disable-background-networking']});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 860}});
    const base = process.env.CANIRUNIT_SMOKE_URL || 'http://127.0.0.1:8000';
    const errors = [];
    page.on("pageerror", (error) => {
      // Chromium can cancel a native transition when automation immediately navigates
      // again or changes the motion preference between the two documents.
      if (error.name === 'InvalidStateError' && /^Transition was aborted because of invalid state\. (Page already revealed|ViewTransition opt-in disabled)$/.test(error.message)) return;
      errors.push(error.message);
    });
    await page.goto(base + '/');
    await page.getByRole('heading', {name: 'Can your PC run it?'}).waitFor();
    const search = page.getByRole('combobox');
    await page.keyboard.press('/');
    assert(await search.evaluate((element) => element === document.activeElement));
    await search.fill('Cyberpunk 2077');
    const result = page.getByRole('listbox', {name: 'Game results'}).getByRole('option').first();
    await result.waitFor();
    await page.keyboard.press('ArrowDown');
    assert.equal(await result.getAttribute('id'), await search.getAttribute('aria-activedescendant'));
    await page.keyboard.press('Escape');
    assert.equal(await search.getAttribute('aria-expanded'), 'false');
    await search.fill('Cyberpunk');
    await result.waitFor();
    await page.keyboard.press('ArrowDown');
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
    await page.locator('#fps-4K-high .fps-number [aria-label="34"]').waitFor();
    finishOld();
    await oldFinished;
    assert.equal(await page.locator('#fps-4K-high .fps-number [aria-label="34"]').count(), 1);
    assert.equal(await page.locator('#fps-results [aria-label="66"]').count(), 0);

    await page.getByRole('link', {name: 'My PC', exact: true}).click();
    await page.getByRole('heading', {name: 'Detected hardware'}).waitFor();
    await page.locator('#gpu-select').waitFor();
    const adapters = await page.locator('#gpu-select option').count();
    assert(adapters > 1);
    assert.equal(await page.getByLabel('Evaluation GPU').inputValue(), '');
    const automaticGpu = page.locator('#active-profile .profile-value strong').first();
    const gpuOverride = page.getByLabel('GPU model override');
    await gpuOverride.fill((await automaticGpu.textContent()).replace(/ · Adapter \d+$/, ''));
    assert.equal(await page.locator('label:has(#gpu-override) .override-chip').count(), 0);
    await gpuOverride.clear();
    await page.getByLabel('Evaluation GPU').selectOption({index: 1});
    await page.getByRole('button', {name: 'Save hardware'}).click();
    await page.getByText('Hardware settings saved', {exact: true}).waitFor();
    await page.getByRole('button', {name: 'Rescan'}).click();
    await page.getByText('Hardware scan updated.', {exact: false}).waitFor();
    assert.notEqual(await page.getByLabel('Evaluation GPU').inputValue(), '');

    await page.setViewportSize({width: 390, height: 844});
    await page.goto(base + '/games/1091500');
    await page.getByRole('heading', {name: 'Requirements', exact: true}).waitFor();
    const width = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert(width[0] <= width[1], 'Mobile viewport overflow');
    await page.getByRole('link', {name: 'Settings', exact: true}).click();
    const networkMode = page.getByText(/^(Offline mode|Online providers enabled)$/);
    await networkMode.waitFor();
    assert.equal(await page.getByRole('button', {name: 'Refresh data'}).isDisabled(),
      (await networkMode.textContent()) === 'Offline mode');
    await page.getByRole('link', {name: 'Blender Open Data', exact: true}).waitFor();
    await page.emulateMedia({reducedMotion: 'reduce'});
    await page.getByRole('link', {name: 'Games', exact: true}).click();
    await page.locator('#recent-games .tile-verdict').first().waitFor();
    const bounds = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth, viewport: innerWidth,
      glow: getComputedStyle(document.querySelector('.hero-glow')).display,
      animations: document.getAnimations().filter(({playState}) => playState === 'running').length,
    }));
    assert.equal(bounds.width, bounds.viewport);
    assert.equal(bounds.glow, 'none');
    assert.equal(bounds.animations, 0);
    await page.getByRole('button', {name: 'Remove Cyberpunk 2077 from recent searches'}).first().focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', {name: 'Undo'}).click();
    await page.locator('#recent-games .tile-card').first().waitFor();
    const field = page.getByRole('combobox');
    await field.fill('https://store.steampowered.com/app/1091500/Cyberpunk_2077/');
    assert.equal(await page.getByRole('button', {name: 'Check this game'}).count(), 1);
    await field.press('Enter');
    await page.waitForURL('**/games/1091500');

    await page.route('**/games/1091500/result', async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({response, json: {...data, fpsRows: [], headlineFps: null}});
    });
    await page.route('**/fps?resolution=1440p', (route) => route.fulfill({status: 500, body: 'Server error'}));
    await page.reload();
    await page.getByRole('radio', {name: '1080p'}).press('ArrowRight');
    await page.locator('#fps-results.error').getByText('The request could not be completed.').waitFor();
    await page.getByRole('radio', {name: '1440p'}).press('ArrowRight');
    await page.locator('#fps-4K-high .fps-number [aria-label="34"]').waitFor();
    assert.equal(await page.locator('#fps-results.error').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Browser workflow verified at 1280px and 390px. Detected ' + (adapters - 1) + ' GPUs.');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
