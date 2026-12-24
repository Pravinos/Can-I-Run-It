const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const base = process.env.CANIRUNIT_SMOKE_URL;
  assert(base, 'Use an isolated offline server with an empty test database');
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  try {
    const page = await browser.newPage({reducedMotion: 'reduce'});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/discover');
    await page.locator('#discover-context').getByText(/Browse the full catalog/).waitFor();
    await page.evaluate(async () => {
      await call('/api/pc', jsonRequest('PUT', {cpu_override: 'AMD Ryzen 5 1600', gpu_override: 'NVIDIA GeForce RTX 4060',
        ram_override_gb: 32, gpu_vram_gb: 8}));
      await call('/api/library/1091500', {method: 'PUT'});
      await call('/api/wishlist/1145360', {method: 'PUT'});
    });
    await page.reload();
    const card = page.locator('#discover-games .suggestion').first();
    await card.waitFor();
    assert.equal(await page.locator('#discover-form input[name=target]').inputValue(), '60');
    assert.equal(await page.getByRole('button', {name: 'For You'}).getAttribute('aria-pressed'), 'true');
    assert.match(await card.locator('p').textContent(), /Cyberpunk 2077|Hades/);
    await page.emulateMedia({reducedMotion: 'no-preference'});
    const animated = await page.evaluate(async () => {
      const toggle = document.querySelector('#discover-toggle');
      toggle.click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return document.querySelector('#discover-performance').getAnimations().length > 0;
    });
    assert(animated, 'Filters should slide open with motion enabled');
    await page.locator('#discover-toggle').click();
    const id = await card.getAttribute('data-game-id');
    await card.getByText('Not interested').click();
    await page.getByText('Restore hidden games').waitFor();
    await card.waitFor();
    assert.notEqual(await card.getAttribute('data-game-id'), id);
    await page.getByText('Restore hidden games').click();
    await page.locator('#discover-games [data-game-id="' + id + '"]').first().waitFor();
    await card.getByText('More like this').click();
    await card.waitFor();
    assert.equal(await page.locator('#discover-seed').inputValue(), id);
    await page.locator('#seed-query').fill('Portal 2');
    await page.getByText('Select a title and choose Find games.').waitFor();
    await page.getByRole('button', {name: 'Find games', exact: true}).click();
    await card.locator('p').getByText(/Like Portal 2/).waitFor();
    const added = await card.getAttribute('data-game-id');
    await card.getByText('Add to wishlist').click();
    await page.getByText(/Added .* to your wishlist/).waitFor();
    assert((await page.evaluate(() => call('/api/wishlist'))).games.some(game => game.id === added));
    await card.waitFor();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({width, height: 800});
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width));
    }
    await page.getByText('Browse All', {exact: true}).click();
    assert.equal(await page.locator('#discover-games .suggestion').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
