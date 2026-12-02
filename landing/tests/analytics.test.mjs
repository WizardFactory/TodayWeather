import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {chromium} from '@playwright/test';

test('a visitor can decline, grant, follow store links and withdraw', async () => {
  const source = readFileSync('landing/ko/index.html');
  const render = id => execFileSync(process.execPath, ['landing/src/analytics/render.mjs'], {
    input: source, env: {...process.env, LANDING_GA_ID: id}, encoding: 'utf8',
  });
  assert.doesNotMatch(render(''), /data-measurement-id|id="analytics-settings"/);
  const html = render('G-TEST123');
  const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH});
  try {
    const page = await browser.newPage();
    const tags = [];
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'www.googletagmanager.com') {
        tags.push(url.href);
        return route.fulfill({contentType: 'text/javascript', body: ''});
      }
      if (url.pathname === '/assets/landing-analytics.js') {
        return route.fulfill({contentType: 'text/javascript', path: 'landing/assets/landing-analytics.js'});
      }
      if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: html});
      await route.abort();
    });
    await page.goto('https://todayweather.ai/?utm_source=google&unreviewed=private');
    await page.context().addCookies(['_ga','_ga_TEST123'].map(name => ({
      name, value: 'stale', domain: '.todayweather.ai', path: '/', secure: true,
    })));
    await page.locator('#analytics-deny').click();
    assert.ok(!(await page.context().cookies()).some(c => c.name.startsWith('_ga')));
    await page.reload();
    assert.deepEqual(tags, []);
    await page.locator('#analytics-settings').click();
    await Promise.all([page.waitForNavigation(), page.locator('#analytics-grant').click()]);
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(x => x.name.includes('googletagmanager.com')));
    await page.evaluate(() => document.addEventListener('click', e => e.preventDefault()));
    for (const target of ['app_store', 'google_play']) await page.locator(`[data-cta="${target}"]`).click();
    const commands = await page.evaluate(() => window.dataLayer.map(args => Array.from(args)));
    assert.deepEqual(commands.filter(([type]) => type === 'event').map(([,name,params]) => [name,params.target]),
      [['cta_click','app_store'],['cta_click','google_play']]);
    assert.equal(commands.filter(([type,,params]) => type === 'config' && params.send_page_view).length, 1);
    assert.equal(commands.find(([type]) => type === 'set')[1].page_location, 'https://todayweather.ai/?utm_source=google');
    assert.doesNotMatch(JSON.stringify(commands), /private|unreviewed/);
    await page.locator('#analytics-settings').click();
    await Promise.all([page.waitForNavigation(), page.locator('#analytics-deny').click()]);
    assert.equal(await page.evaluate(() => typeof window.dataLayer), 'undefined');
    assert.equal(tags.length, 1);
  } finally {
    await browser.close();
  }
});
