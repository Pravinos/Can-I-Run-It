const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 900}, reducedMotion: 'reduce'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto((process.env.CANIRUNIT_SMOKE_URL || 'http://127.0.0.1:8018') + '/my-pc');
    await page.locator('#hardware-form').waitFor({state: 'visible'});
    await page.getByLabel('RAM override (GB)', {exact: true}).fill('64');
    await page.getByRole('button', {name: 'Save hardware', exact: true}).click();
    await page.waitForFunction(() => document.querySelector('#active-profile').textContent.includes('64 GB RAM'));
    assert.match(await page.locator('#inventory').textContent(), /32 GB/);
    await page.locator('#profile-name').fill('64 GB upgrade');
    await page.getByRole('button', {name: 'Save current profile'}).click();
    await page.getByRole('heading', {name: '64 GB upgrade'}).waitFor();
    await page.reload();
    await page.locator('#hardware-form').waitFor({state: 'visible'});
    assert.equal(await page.locator('#ram-override').inputValue(), '64');
    await page.getByRole('button', {name: 'Reset overrides'}).click();
    await page.waitForFunction(() => document.querySelector('#ram-override').value === '');
    assert.match(await page.locator('#active-profile').textContent(), /32 GB RAM/);
    await page.getByRole('button', {name: 'Load overrides'}).click();
    await page.waitForFunction(() => document.querySelector('#ram-override').value === '64');
    await page.setViewportSize({width: 390, height: 844});
    await page.locator('[aria-labelledby="override-heading"]').screenshot({path: '.smoke/ram-override-mobile.png'});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log('RAM override save, persistence, reset, profile restore and mobile checks passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
