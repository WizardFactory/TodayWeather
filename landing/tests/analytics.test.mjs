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
    await page.goto('https://todayweather.ai/?utm_source=google&utm_medium=cpc&utm_campaign=winter_2026_12&utm_content=gloves&unreviewed=private&gclid=test123');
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
    assert.equal(
      commands.find(([type]) => type === 'set')[1].page_location,
      'https://todayweather.ai/?utm_source=google&utm_medium=cpc&utm_campaign=winter_2026_12&utm_content=gloves',
    );
    assert.doesNotMatch(JSON.stringify(commands), /private|unreviewed|gclid/);
    await page.locator('#analytics-settings').click();
    await Promise.all([page.waitForNavigation(), page.locator('#analytics-deny').click()]);
    assert.equal(await page.evaluate(() => typeof window.dataLayer), 'undefined');
    assert.equal(tags.length, 1);

    for (const [pagePath, sourceFile, campaign, content, expectedQuery] of [
      ['/', 'landing/ko/index.html', 'winter_2026_12', 'daycare', 'utm_source=google&utm_medium=cpc&utm_campaign=winter_2026_12&utm_content=daycare'],
      ['/', 'landing/ko/index.html', 'winter_2026_12', 'snow', 'utm_source=google&utm_medium=cpc&utm_campaign=winter_2026_12&utm_content=snow'],
      ['/', 'landing/ko/index.html', 'winter_2026_12', 'unlisted', 'utm_source=google&utm_medium=cpc&utm_campaign=winter_2026_12'],
      ['/', 'landing/ko/index.html', 'unlisted', 'gloves', 'utm_source=google&utm_medium=cpc&utm_content=gloves'],
      ['/ko/compare/', 'landing/ko/compare/index.html', 'yesterday_search_2026_12', 'compare', 'utm_source=google&utm_medium=cpc&utm_campaign=yesterday_search_2026_12&utm_content=compare'],
      ['/ko/compare/', 'landing/ko/compare/index.html', 'yesterday_dg_2026_12', 'number', 'utm_source=google&utm_medium=cpc&utm_campaign=yesterday_dg_2026_12&utm_content=number'],
      ['/ko/compare/', 'landing/ko/compare/index.html', 'yesterday_dg_2026_12', 'simple', 'utm_source=google&utm_medium=cpc&utm_campaign=yesterday_dg_2026_12&utm_content=simple'],
      ['/ko/compare/', 'landing/ko/compare/index.html', 'yesterday_search_2026_12', 'unlisted', 'utm_source=google&utm_medium=cpc&utm_campaign=yesterday_search_2026_12'],
      ['/ko/widget/', 'landing/ko/widget/index.html', 'yesterday_search_2026_12', 'widget', 'utm_source=google&utm_medium=cpc&utm_campaign=yesterday_search_2026_12&utm_content=widget'],
      ['/ko/widget/', 'landing/ko/widget/index.html', 'yesterday_dg_2026_12', 'widget', 'utm_source=google&utm_medium=cpc&utm_campaign=yesterday_dg_2026_12&utm_content=widget'],
      ['/ko/widget/', 'landing/ko/widget/index.html', 'unlisted', 'widget', 'utm_source=google&utm_medium=cpc&utm_content=widget'],
    ]) {
      const subHtml = execFileSync(process.execPath, ['landing/src/analytics/render.mjs'], {
        input: readFileSync(sourceFile), env: {...process.env, LANDING_GA_ID: 'G-TEST123'}, encoding: 'utf8',
      });
      const p = await browser.newPage();
      await p.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.hostname === 'www.googletagmanager.com') {
          return route.fulfill({contentType: 'text/javascript', body: ''});
        }
        if (url.pathname.endsWith('/assets/landing-analytics.js')) {
          return route.fulfill({contentType: 'text/javascript', path: 'landing/assets/landing-analytics.js'});
        }
        if (url.pathname === pagePath) return route.fulfill({contentType: 'text/html', body: subHtml});
        await route.abort();
      });
      await p.context().addCookies([{name: 'tw_consent', value: 'granted', domain: 'todayweather.ai', path: '/', secure: true}]);
      await p.goto(`https://todayweather.ai${pagePath}?utm_source=google&utm_medium=cpc&utm_campaign=${campaign}&utm_content=${content}&gclid=ignore`);
      await p.waitForFunction(() => Array.isArray(window.dataLayer) && window.dataLayer.some(a => a[0] === 'set'));
      const setArgs = await p.evaluate(() => window.dataLayer.map(a => Array.from(a)).find(a => a[0] === 'set'));
      assert.equal(setArgs[1].page_location, `https://todayweather.ai${pagePath}?${expectedQuery}`);
      await p.close();
    }

    for (const [locale, expectedLang, expectedSettings, expectedGrant, expectedDeny, expectedWithdraw, excluded] of [
      ['ko-KR', 'ko', '분석 설정', '동의', '거부', '동의 철회', ['Accept', 'Decline', '拒否', '解析設定']],
      ['en-US', 'en', 'Analytics settings', 'Accept', 'Decline', 'Withdraw consent', ['동의', '거부', '拒否', '解析設定']],
      ['ja-JP', 'ja', '解析設定', '同意', '拒否', '同意を撤回', ['Accept', 'Decline', '거부', '분석 설정']],
      ['fr-FR', 'ko', '분석 설정', '동의', '거부', '동의 철회', ['Accept', 'Decline', '拒否']],
    ]) {
      const context = await browser.newContext({locale});
      try {
        await context.route('**/*', async route => {
          const url = new URL(route.request().url());
          if (url.hostname === 'www.googletagmanager.com') {
            return route.fulfill({contentType: 'text/javascript', body: ''});
          }
          if (url.pathname === '/assets/landing-analytics.js') {
            return route.fulfill({contentType: 'text/javascript', path: 'landing/assets/landing-analytics.js'});
          }
          if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: html});
          await route.abort();
        });
        const lp = await context.newPage();
        await lp.goto('https://todayweather.ai/');
        assert.equal(await lp.locator('#analytics-preferences').getAttribute('lang'), expectedLang);
        assert.equal(await lp.locator('#analytics-settings').textContent(), expectedSettings);
        assert.equal(await lp.locator('#analytics-notice').getAttribute('lang'), expectedLang);
        assert.equal(await lp.locator('#analytics-grant').textContent(), expectedGrant);
        assert.equal(await lp.locator('#analytics-deny').textContent(), expectedDeny);
        const prefsText = await lp.locator('#analytics-preferences').textContent();
        for (const forbidden of excluded) {
          assert.ok(!prefsText.includes(forbidden), `${locale} should not show ${forbidden}`);
        }
        const lp2 = locale === 'ja-JP' ? await context.newPage() : null;
        if (lp2) {
          await lp2.goto('https://todayweather.ai/');
          assert.equal(await lp2.locator('#analytics-deny').textContent(), expectedDeny);
        }
        await lp.locator('#analytics-grant').click();
        await lp.waitForFunction(() => performance.getEntriesByType('resource').some(x => x.name.includes('googletagmanager.com')));
        await lp.locator('#analytics-settings').click();
        assert.equal(await lp.locator('#analytics-deny').textContent(), expectedWithdraw);
        if (lp2) {
          await lp2.waitForFunction(
            expected => document.getElementById('analytics-deny')?.textContent === expected,
            expectedWithdraw,
          );
          await Promise.all([lp.waitForNavigation(), lp.locator('#analytics-deny').click()]);
          await lp2.waitForFunction(
            expected => document.getElementById('analytics-deny')?.textContent === expected,
            expectedDeny,
          );
          await lp2.close();
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
