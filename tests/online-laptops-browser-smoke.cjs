const assert = require('node:assert/strict');
const {chromium} = require('playwright');

// Opt-in live integration check against an isolated server; no real user profiles.
(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: 'reduce'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto((process.env.CANIRUNIT_SMOKE_URL || 'http://127.0.0.1:8019') + '/my-pc');
    await page.locator('#hardware-form').waitFor({state: 'visible'});
    await page.locator('#laptop-picker summary').click();
    assert.equal(await page.locator('#laptop-search-source').inputValue(), 'online');
    await page.locator('#laptop-query').fill('MSI Cyborg 15 A13VF');
    await page.getByRole('button', {name: 'Search laptops', exact: true}).click();
    const result = page.getByRole('button', {name: 'Select MSI Cyborg 15 A13VF', exact: true});
    await result.waitFor({timeout: 30000});
    await page.locator('#laptop-picker').screenshot({path: '.smoke/online-laptops-search-desktop.png'});
    await result.click();
    await page.locator('#laptop-create-form').waitFor({state: 'visible', timeout: 30000});
    assert.match(await page.locator('#laptop-selected-specs').textContent(), /i7-13620H/);
    assert.match(await page.locator('#laptop-selected-specs').textContent(), /RTX 4060 Laptop GPU/);
    assert.match(await page.locator('#laptop-selected-specs').textContent(), /45 W/);
    assert.equal(await page.locator('#laptop-ram').inputValue(), '16');
    await page.locator('#laptop-picker').screenshot({path: '.smoke/online-laptops-review-desktop.png'});
    await page.setViewportSize({width: 390, height: 844});
    await page.locator('#laptop-picker').screenshot({path: '.smoke/online-laptops-review-mobile.png'});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('#laptop-name').fill('Live Cyborg profile');
    await page.getByRole('button', {name: 'Create laptop profile'}).click();
    const saved = page.locator('.saved-profile').filter({has: page.getByRole('heading', {name: 'Live Cyborg profile'})});
    await saved.waitFor();
    await saved.getByRole('button', {name: 'Use for game checks'}).click();
    await page.locator('#laptop-active').waitFor({state: 'visible'});
    await page.reload();
    await page.locator('#laptop-active').waitFor({state: 'visible'});
    assert.match(await page.locator('#active-profile').textContent(), /RTX 4060 Laptop GPU/);
    await page.locator('#laptop-picker summary').click();
    await page.route('**/api/laptops?**', route => route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({detail: 'Notebookcheck could not be reached.'})}));
    await page.locator('#laptop-query').fill('Unavailable model');
    await page.getByRole('button', {name: 'Search laptops', exact: true}).click();
    await page.waitForFunction(() => document.querySelector('#laptop-search-status').classList.contains('error'));
    assert.match(await page.locator('#laptop-search-status').textContent(), /could not be reached/);
    await page.unroute('**/api/laptops?**');
    await page.locator('#laptop-query').fill('ASUS');
    await page.locator('#laptop-search-source').selectOption('bundled');
    await page.getByRole('button', {name: /Select ASUS/}).waitFor();
    await page.locator('#laptop-picker').screenshot({path: '.smoke/online-laptops-fallback-mobile.png'});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log('Live Notebookcheck search, Cyborg specs, import, activation, persistence, error recovery, offline fallback and mobile checks passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
