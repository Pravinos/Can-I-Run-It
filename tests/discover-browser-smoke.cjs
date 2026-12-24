const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  const base = process.env.CANIRUNIT_SMOKE_URL || 'http://127.0.0.1:8000';
  try {
    const page = await browser.newPage({reducedMotion: 'reduce'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    await page.goto(base + '/settings');
    await page.evaluate(() => localStorage.setItem('canirunit.fpsTarget', '144'));
    await page.reload();
    assert.equal(await page.getByLabel('Target FPS').inputValue(), '60');
    await page.getByLabel('Preferred resolution').selectOption('1440p');
    await page.getByLabel('Target FPS').fill('90');
    await page.getByRole('button', {name: 'Save preferences'}).click();
    await page.getByText('Preferences saved.').waitFor();
    await page.route('**/api/discover?*', route => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('target') === '500') return route.fulfill({json: {next: null, games: []}});
      const more = params.get('offset') === '1';
      return route.fulfill({json: {next: more ? null : 1, games: [{
        id: more ? '620' : '1091500', name: more ? 'Portal 2' : 'Cyberpunk 2077',
        partial: true, fps: {fps: 96}
      }]}});
    });
    await page.getByRole('link', {name: 'Discover games'}).click();
    await page.getByText('Cyberpunk 2077').waitFor();
    const toggle = page.locator('#discover-toggle');
    assert(await page.locator('#discover-performance').isHidden());
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#discover-performance').evaluate(node => node.getAnimations().length), 0);
    await page.getByLabel('Minimum FPS').fill('120');
    await page.getByRole('button', {name: 'Reset filters'}).click();
    await page.getByText('Cyberpunk 2077').waitFor();
    assert.equal(await page.getByLabel('Resolution').inputValue(), '1440p');
    assert.equal(await page.getByLabel('Minimum FPS').inputValue(), '90');
    await page.getByRole('button', {name: 'Find more games'}).click();
    await page.getByText('Portal 2').waitFor();
    assert.equal(await page.locator('#discover-games li').count(), 2);
    for (const width of [320, 390, 1024]) {
      await page.setViewportSize({width, height: 800});
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('nav a')].every(a => a.getBoundingClientRect().right <= innerWidth)), String(width));
    }
    await page.getByLabel('Minimum FPS').fill('500');
    await page.getByRole('button', {name: 'Find games', exact: true}).click();
    await page.getByRole('button', {name: 'Search without an FPS limit'}).click();
    assert.equal(await page.getByLabel('Minimum FPS').inputValue(), '');
    await page.route('**/games/1091500/result*', async route => {
      const response = await route.fetch();
      const data = await response.json();
      data.status = 'space';
      data.tiers.minimum = {status: 'fail', rows: [{key: 'storage', label: 'Storage', status: 'fail',
        requirement: '70 GB', your_pc: '35 GB', space: {needed: 70 * 1024 ** 3, free: 35 * 1024 ** 3}}]};
      await route.fulfill({response, json: data});
    });
    await page.getByText('Cyberpunk 2077').click();
    await page.locator('#result-title').getByText('Free up 35 GB').waitFor();
    assert(await page.getByRole('radio', {name: '1440p'}).isChecked());
    const target = page.locator('#fps-target');
    assert.equal(await target.inputValue(), '60');
    await target.fill('120');
    await target.blur();
    assert.equal(await target.inputValue(), '120');
    await page.reload();
    await page.locator('#result-title').getByText('Free up 35 GB').waitFor();
    assert.equal(await target.inputValue(), '60');
    await page.getByRole('radio', {name: '1440p'}).press('ArrowRight');
    await page.goto(base + '/library');
    assert.equal(await page.locator('#comparison-resolution').inputValue(), '4K');
    assert.equal(await page.locator('#library-target').textContent(), '90');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
