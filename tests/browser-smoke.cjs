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
    let releaseResult;
    const resultPending = new Promise((resolve) => { releaseResult = resolve; });
    const resultURL = '**/api/games/1091500/result';
    await page.route(resultURL, async (route) => {
      await resultPending;
      await route.continue();
    });
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForURL('**/games/1091500');
    const addToLibrary = page.getByRole('button', {name: 'Add to library'});
    await addToLibrary.waitFor();
    assert.equal(await addToLibrary.isEnabled(), true);
    assert.equal(await page.getByRole('heading', {name: 'Cyberpunk 2077'}).count(), 0);
    releaseResult();
    await page.getByRole('heading', {name: 'Cyberpunk 2077'}).waitFor();
    await page.unroute(resultURL);
    await page.locator('.fps-table tbody tr').last().waitFor();
    assert.notEqual(await addToLibrary.locator('.library-icon-add').evaluate((path) => getComputedStyle(path).display), 'none');
    assert.equal(await addToLibrary.locator('svg').evaluate((icon) => getComputedStyle(icon).opacity), '1');
    const headerLayout = await page.locator('.game-heading-toolbar').evaluate((toolbar) => {
      const back = toolbar.querySelector('a').getBoundingClientRect();
      const button = toolbar.querySelector('button').getBoundingClientRect();
      return back.right <= button.left && Math.abs(back.top + back.bottom - button.top - button.bottom) < 2;
    });
    assert(headerLayout, 'The library button should align with All games on desktop');
    const addWidth = await addToLibrary.evaluate((button) => button.offsetWidth);
    await addToLibrary.evaluate((button) => {
      const observer = new MutationObserver(() => {
        button.dataset.testAnimated = String(button.getAnimations().some((animation) => animation instanceof Animation &&
          animation.effect.getKeyframes().some((frame) => frame.scale === '1.025')));
        observer.disconnect();
      });
      observer.observe(button, {attributeFilter: ['data-saved']});
    });
    await addToLibrary.click();
    const savedAction = page.getByRole('button', {name: 'Remove from library'});
    await savedAction.waitFor();
    assert.equal(await savedAction.locator('svg').evaluate((icon) => getComputedStyle(icon).opacity), '1');
    assert(await savedAction.locator('.library-icon-saved').isVisible());
    assert.equal(await savedAction.locator('.library-icon-add').evaluate((path) => getComputedStyle(path).display), 'none');
    assert.equal(await savedAction.evaluate((button) => button.offsetWidth), addWidth);
    assert.equal(await savedAction.getAttribute('data-test-animated'), 'true');
    const libraryToast = page.locator('#toasts [data-toast-group="library-action"]');
    await libraryToast.getByText('Added to your library.', {exact: true}).waitFor();
    let releaseLibrary;
    const libraryPending = new Promise((resolve) => { releaseLibrary = resolve; });
    const libraryURL = '**/api/library';
    await page.route(libraryURL, async (route) => {
      await libraryPending;
      await route.continue();
    });
    await page.getByRole('link', {name: 'My Library', exact: true}).click();
    const librarySkeleton = page.locator('#library-skeleton');
    await librarySkeleton.waitFor();
    const shimmer = await librarySkeleton.locator('.release-art').first()
      .evaluate((element) => getComputedStyle(element, '::after').animationName);
    assert.equal(shimmer, 'skeleton-shimmer');
    releaseLibrary();
    const savedCard = page.locator('#library-games .tile-card');
    await savedCard.locator('.tile-verdict').waitFor();
    await page.unroute(libraryURL);
    assert.equal(await librarySkeleton.isVisible(), false);
    assert.equal(await savedCard.count(), 1);
    assert.equal(await savedCard.locator('strong').textContent(), 'Cyberpunk 2077');
    await page.locator('#performance-dashboard summary').click();
    const stats = page.locator('.dashboard-stats button');
    await stats.first().waitFor();
    await page.setViewportSize({width: 320, height: 720});
    assert(await page.locator('#performance-dashboard').evaluate(node =>
      node.getBoundingClientRect().right <= innerWidth && node.scrollWidth <= node.clientWidth));
    await page.locator('#performance-dashboard summary').click();
    await stats.first().waitFor({state: 'hidden'});
    await page.setViewportSize({width: 1280, height: 800});
    await page.locator('#performance-dashboard summary').click();
    await stats.first().waitFor();
    assert.equal((await stats.locator('strong').allTextContents()).slice(0, 3).reduce((sum, n) => sum + Number(n), 0), 1);
    await page.locator('.dashboard-stats button:enabled').first().click();
    assert.equal(await savedCard.count(), 1);
    await page.locator('#library-clear').click();
    await savedCard.click();
    await page.waitForURL('**/games/1091500');
    await page.getByRole('button', {name: 'Remove from library'}).waitFor();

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

    await page.getByLabel('GPU model override').fill('GeForce RTX 4060');
    await page.getByLabel('Simulated GPU VRAM (GB)').fill('8');
    await page.getByLabel('Simulated GPU DirectX support').selectOption('12');
    const simulationSaved = page.waitForResponse((response) => response.url().endsWith('/api/pc') && response.request().method() === 'PUT');
    await page.getByRole('button', {name: 'Save hardware'}).click();
    const simulation = await (await simulationSaved).json();
    assert.equal(simulation.profile.gpu.vram, 8 * 1024 ** 3);
    assert.equal(simulation.profile.gpu.dx12, true);
    await page.getByRole('button', {name: 'Reset overrides'}).click();
    await page.getByText('Overrides reset', {exact: true}).waitFor();
    assert.equal(await page.getByLabel('GPU model override').inputValue(), '');
    assert.equal(await page.getByLabel('Simulated GPU VRAM (GB)').inputValue(), '');
    assert.equal(await page.getByLabel('Simulated GPU DirectX support').inputValue(), 'unknown');

    await page.setViewportSize({width: 390, height: 844});
    const currentVerdict = page.waitForResponse((response) => response.url().endsWith('/api/verdicts') && response.ok());
    await page.getByRole('link', {name: 'My Library', exact: true}).click();
    await savedCard.scrollIntoViewIfNeeded();
    const {results} = await (await currentVerdict).json();
    const {status, unknownReason} = results.find(({appId}) => appId === '1091500');
    const badge = savedCard.locator('.tile-verdict');
    await badge.waitFor();
    const verdictLabels = {runs: 'RUNS', playable: 'PLAYABLE', below: 'BELOW MIN', space: 'NEEDS SPACE', unknown: {partial: 'PARTIAL DATA', unresolved: 'UNVERIFIED', unavailable: 'UNAVAILABLE'}[unknownReason] || 'UNAVAILABLE'};
    assert((await badge.textContent()).startsWith(verdictLabels[status]));
    const libraryWidth = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    assert(libraryWidth[0] <= libraryWidth[1], 'Mobile library viewport overflow');
    await page.getByRole('button', {name: 'Remove Cyberpunk 2077 from library'}).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', {name: 'No saved games yet'}).waitFor();
    assert(await page.getByRole('link', {name: 'Browse games', exact: true}).evaluate((link) => link === document.activeElement));
    await page.goto(base + '/games/1091500');
    await page.setViewportSize({width: 320, height: 680});
    await addToLibrary.click();
    const removeFromLibrary = page.getByRole('button', {name: 'Remove from library'});
    await removeFromLibrary.waitFor();
    const mobileHeader = await page.locator('.game-heading-toolbar').evaluate((toolbar) => {
      const back = toolbar.querySelector('a').getBoundingClientRect();
      const [library, wishlist] = [...toolbar.querySelectorAll('button')].map(button => button.getBoundingClientRect());
      return back.bottom <= library.top && library.right <= wishlist.left && wishlist.right <= innerWidth;
    });
    assert(mobileHeader, 'Both collection buttons should fit below All games at 320px');
    await removeFromLibrary.click();
    await addToLibrary.waitFor();
    await libraryToast.getByText('Removed from your library.', {exact: true}).waitFor();
    assert.equal(await libraryToast.count(), 1);
    assert(await libraryToast.evaluate((toast) => innerWidth - toast.getBoundingClientRect().right <= 17));
    await page.setViewportSize({width: 390, height: 844});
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
    await page.locator('#recent-games .tile-card').first().scrollIntoViewIfNeeded();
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

    await page.evaluate(() => {
      localStorage.removeItem('canirunit.resolution');
      localStorage.removeItem('canirunit.settings.fpsTarget');
    });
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
    console.log('Browser workflow verified at 1280px, 390px, and 320px. Detected ' + (adapters - 1) + ' GPUs.');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
