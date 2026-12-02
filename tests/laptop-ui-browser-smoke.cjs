const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const candidate = {id: 'nbc-739201', name: 'MSI Cyborg 15 A13VF', needs_details: true};
    let releaseSearch, releaseDetail;
    const searchGate = new Promise(resolve => { releaseSearch = resolve; });
    const detailGate = new Promise(resolve => { releaseDetail = resolve; });
    await page.route('**/api/laptops?**source=online', async route => {
      await searchGate;
      await route.fulfill({json: {source: 'online', total: 1, configurations: [candidate]}});
    });
    await page.route('**/api/laptops/nbc-739201', async route => {
      await detailGate;
      await route.fulfill({json: {configuration: {
        id: candidate.id, brand: 'MSI', model: 'Cyborg 15 A13VF', sku: candidate.name,
        region: 'Catalog configuration', cpu: 'Intel Core i7-13620H', gpu: 'NVIDIA GeForce RTX 4060 Laptop GPU',
        vram_gb: 8, tgp_w: 45, ram_gb: 16, os: 'Windows 11 Home', source_name: 'Notebookcheck',
        source_url: 'https://www.notebookcheck.net/MSI-Cyborg-15-A13VF.739201.0.html', retrieved_at: 1796200000
      }}});
    });
    await page.goto((process.env.CANIRUNIT_SMOKE_URL || 'http://127.0.0.1:8018') + '/my-pc');
    await page.locator('#hardware-form').waitFor({state: 'visible'});
    await page.locator('#laptop-picker summary').click();
    await page.locator('#laptop-query').fill('MSI Cyborg 15 A13VF');
    await page.locator('#laptop-search-source').focus();
    assert.equal(await page.locator('#laptop-search-status').textContent(), '');
    await page.locator('#laptop-picker').screenshot({path: '.smoke/laptop-ui-idle.png'});
    const search = page.locator('#laptop-search-form button');
    const initialWidth = (await search.boundingBox()).width;
    await search.click();
    await page.locator('.laptop-result-skeleton').first().waitFor();
    assert.equal(await search.isDisabled(), true);
    assert.equal(await search.getAttribute('aria-busy'), 'true');
    assert.equal((await search.boundingBox()).width, initialWidth);
    assert.match(await page.locator('#laptop-search-status').textContent(), /Searching Notebookcheck/);
    await page.locator('#laptop-picker').screenshot({path: '.smoke/laptop-ui-searching.png'});
    releaseSearch();
    const select = page.getByRole('button', {name: 'Select MSI Cyborg 15 A13VF', exact: true});
    await select.waitFor();
    assert.equal(await page.locator('.laptop-result-skeleton').count(), 0);
    await select.click();
    assert.equal(await select.getAttribute('aria-busy'), 'true');
    await page.locator('#laptop-picker').screenshot({path: '.smoke/laptop-ui-loading-specs.png'});
    releaseDetail();
    await page.locator('#laptop-create-form').waitFor({state: 'visible'});
    assert.equal(await page.locator('#laptop-coverage').isVisible(), false);
    await page.getByRole('button', {name: 'Back to results'}).click();
    assert.doesNotMatch(await page.locator('#laptop-search-status').textContent(), /Loading/);
    await page.setViewportSize({width: 390, height: 844});
    await page.locator('#laptop-results').evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {}))));
    await page.locator('#laptop-picker').screenshot({path: '.smoke/laptop-ui-mobile.png'});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.emulateMedia({reducedMotion: 'reduce'});
    await select.click();
    await page.locator('#laptop-create-form').waitFor({state: 'visible'});
    assert.equal(await page.locator('#laptop-create-form').evaluate(node => node.getAnimations().length), 0);
    assert.deepEqual(errors, []);
    console.log('Laptop UI loading, stable buttons, state transitions, mobile and reduced-motion checks passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
