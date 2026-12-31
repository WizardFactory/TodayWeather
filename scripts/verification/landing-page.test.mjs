import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {brotliDecompressSync} from 'node:zlib';
import {MARKETING_PAGES, documentForm, linkPage, linkedPages, packageForm} from '../landing-links.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const landing = join(root, 'landing');
function collectPages(dir) {
  const found = [];
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['assets', 'root', 'src', 'tests'].includes(entry.name)) continue;
      found.push(...collectPages(full));
    } else if (entry.name === 'index.html') {
      found.push(full);
    }
  }
  return found.sort();
}

const pages = collectPages(landing);
const siteRoutes = new Map([
  ['/', join(landing, 'ko/index.html')],
  ['/ko/compare/', join(landing, 'ko/compare/index.html')],
  ['/ko/widget/', join(landing, 'ko/widget/index.html')],
]);
// Every page has two forms: as checked in, and with the links that the release adds (specs/issue-3452.md "Link promotion").
const addressOf = new Map([...siteRoutes].map(([address, page]) => [page, address]));
const linkedForm = (page) => linkPage(readFileSync(page, 'utf8'), addressOf.get(page));
const newLinks = [
  ['/ko/weather/', '도시별 날씨'],
  ['/ko/guide/', '날씨 가이드'],
  ['/ko/help/', '이용 안내'],
];
const identity = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://todayweather.ai/#organization',
      name: '주식회사 플라잉',
      url: 'https://todayweather.ai/',
      email: 'todayweather@wizardfactory.net',
    },
    {
      '@type': 'WebSite',
      '@id': 'https://todayweather.ai/#website',
      name: '오늘날씨',
      url: 'https://todayweather.ai/',
      inLanguage: 'ko',
      publisher: {'@id': 'https://todayweather.ai/#organization'},
    },
  ],
};
const jsonLd = /<script type="application\/ld\+json">([^<]*)<\/script>/g;
const storeCampaignByPage = new Map([
  [join(landing, 'ko/index.html'), 'landing'],
  [join(landing, 'ko/compare/index.html'), 'landing_compare'],
  [join(landing, 'ko/widget/index.html'), 'landing_widget'],
]);

// WOFF2 keeps the cmap table untransformed inside one Brotli stream; its offset is
// the sum of the stored lengths of the tables before it. Known-tag indexes: cmap 0,
// hmtx 3, glyf 10, loca 11 (https://www.w3.org/TR/WOFF2/#table_dir_format).
function woff2Cmap(file) {
  const font = readFileSync(file);
  assert.equal(font.toString('latin1', 0, 4), 'wOF2', 'not a WOFF2 file');
  const tables = font.readUInt16BE(12);
  const compressedSize = font.readUInt32BE(20);
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i += 1) {
      const byte = font[at++];
      value = value * 128 + (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
    throw new Error('malformed table length');
  };
  let offset = 0;
  let cmap;
  for (let i = 0; i < tables; i += 1) {
    const flags = font[at++];
    const tag = flags & 0x3f;
    const version = flags >> 6;
    if (tag === 63) at += 4;
    const originalLength = base128();
    const transformed = tag === 10 || tag === 11 ? version !== 3 : tag === 3 ? version === 1 : version !== 0;
    const length = transformed ? base128() : originalLength;
    if (tag === 0) cmap = [offset, length];
    offset += length;
  }
  assert.ok(cmap, 'no cmap table');
  const data = brotliDecompressSync(font.subarray(at, at + compressedSize));
  assert.equal(data.length, offset, 'table data does not match the directory');
  const table = data.subarray(cmap[0], cmap[0] + cmap[1]);
  const codes = new Set();
  for (let i = 0; i < table.readUInt16BE(2); i += 1) {
    const platform = table.readUInt16BE(4 + i * 8);
    const encoding = table.readUInt16BE(6 + i * 8);
    if (!(platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10)))) continue;
    const sub = table.subarray(table.readUInt32BE(8 + i * 8));
    const format = sub.readUInt16BE(0);
    if (format === 12) {
      for (let g = 0; g < sub.readUInt32BE(12); g += 1) {
        const start = sub.readUInt32BE(16 + g * 12);
        const end = sub.readUInt32BE(20 + g * 12);
        const glyph = sub.readUInt32BE(24 + g * 12);
        for (let code = start; code <= end; code += 1) if (glyph + code - start) codes.add(code);
      }
    } else if (format === 4) {
      const segments = sub.readUInt16BE(6) / 2;
      const ends = 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const ranges = deltas + segments * 2;
      for (let s = 0; s < segments; s += 1) {
        const start = sub.readUInt16BE(starts + s * 2);
        const end = sub.readUInt16BE(ends + s * 2);
        const delta = sub.readUInt16BE(deltas + s * 2);
        const range = sub.readUInt16BE(ranges + s * 2);
        for (let code = start; code <= end && code < 0xffff; code += 1) {
          let glyph = code;
          if (range) {
            glyph = sub.readUInt16BE(ranges + s * 2 + range + (code - start) * 2);
            if (!glyph) continue;
          }
          if ((glyph + delta) & 0xffff) codes.add(code);
        }
      }
    }
  }
  return codes;
}

// The text a browser renders in the body. Only the four basic character references
// are allowed, so a reference cannot hide a character from the coverage check.
function renderedCharacters(html, page) {
  const body = html.split(/<body[^>]*>/)[1].replace(/<[^>]*>/g, '');
  const references = body.match(/&[#\w]+;/g) ?? [];
  const other = references.filter((reference) => !['&amp;', '&lt;', '&gt;', '&quot;'].includes(reference));
  assert.deepEqual(other, [], `${page}: write the character itself instead of a reference`);
  const text = body.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  return new Set(text.replace(/\s/g, ''));
}

function attribute(html, pattern) {
  return [...html.matchAll(pattern)].map((match) => match[1]);
}

test('the landing has at least one page', () => {
  assert.ok(pages.length > 0);
});

test('the subset font has a glyph for every character the pages render', () => {
  const covered = woff2Cmap(join(landing, 'assets/landing-sans.woff2'));
  assert.ok(covered.size > 0);
  for (const page of pages) {
    for (const html of [readFileSync(page, 'utf8'), linkedForm(page)]) {
      const missing = [...renderedCharacters(html, page)].filter((char) => !covered.has(char.codePointAt(0)));
      assert.deepEqual(missing, [], `${page}: rerun scripts/landing-font-subset.py`);
    }
  }
});

test('the font ships with its license', () => {
  assert.deepEqual(
    readFileSync(join(landing, 'assets/landing-sans-OFL.txt')),
    readFileSync(join(root, 'web/src/assets/Pretendard-OFL.txt')),
  );
});

test('every local file a page references exists', () => {
  for (const [page, html, generated] of pages.flatMap((page) => [
    [page, readFileSync(page, 'utf8'), []],
    // The generated pages have no file here. npm run test:site finds them in the built tree.
    [page, linkedForm(page), newLinks.map(([address]) => address)],
  ])) {
    const references = [
      ...attribute(html, /\s(?:src|href)="([^"]+)"/g),
      ...attribute(html, /\ssrcset="([^"]+)"/g)
        .flatMap((value) => value.split(',').map((candidate) => candidate.trim().split(/\s+/)[0])),
    ].filter((value) => !/^(?:https?:|mailto:|#)/.test(value));
    assert.ok(references.length > 0);
    for (const reference of references) {
      if (generated.includes(reference)) continue;
      if (reference.startsWith('/')) {
        const target = siteRoutes.get(reference);
        assert.ok(target && existsSync(target), `${page}: unmapped site route ${reference}`);
      } else {
        assert.ok(existsSync(resolve(dirname(page), reference)), `${page}: ${reference}`);
      }
    }
  }
});

test('the stylesheet loads the subset font beside it', () => {
  const css = readFileSync(join(landing, 'landing.css'), 'utf8');
  assert.deepEqual(attribute(css, /url\("([^"]+)"\)/g), ['assets/landing-sans.woff2']);
});

test('the native summaries link straight to their stores', () => {
  for (const page of pages) {
    const campaign = storeCampaignByPage.get(page);
    assert.ok(campaign, `${page}: register expected store campaign`);
    const expected = new Map([
      ['iPhone 앱', `https://apps.apple.com/kr/app/apple-store/id1041700694?pt=117919046&ct=${campaign}&mt=8`],
      ['Android 앱', `https://play.google.com/store/apps/details?id=net.wizardfactory.todayweather&referrer=utm_source%3Dtodayweather.ai%26utm_medium%3Dweb%26utm_campaign%3D${campaign}`],
    ]);
    const html = readFileSync(page, 'utf8');
    const links = [...html.matchAll(/<h3><a href="([^"]+)"[^>]*>([^<]+)</g)]
      .map((match) => [match[2].trim(), match[1].replace(/&amp;/g, '&')]);
    assert.deepEqual(new Map(links), expected, page);
    assert.doesNotMatch(html, /name="apple-itunes-app"/, `${page}: no Smart App Banner on the landing`);
  }
});

test('every App Store campaign link uses one provider token', () => {
  // Landing page, web app and share-link fallback (golden contract) must report to the same App Store Connect account.
  const sources = [
    ...pages.map((page) => readFileSync(page, 'utf8').replace(/&amp;/g, '&')),
    readFileSync(join(root, 'web/src/deeplink.ts'), 'utf8'),
    readFileSync(join(root, 'specs/deeplink.golden.json'), 'utf8'),
  ];
  const tokens = sources.map((source) => {
    const links = source.match(/https:\/\/apps\.apple\.com\/[^"'\s]*id1041700694[^"'\s]*/g) ?? [];
    assert.ok(links.length > 0, 'an App Store link');
    return links.map((link) => new URL(link).searchParams.get('pt'));
  }).flat();
  assert.match(tokens[0] ?? '', /^\d+$/);
  assert.deepEqual(new Set(tokens), new Set([tokens[0]]));
});

test('the desktop store QR is the WebApp QR for the store fallback link', () => {
  const source = readFileSync(join(root, 'web/src/AppQrCode.tsx'), 'utf8');
  assert.match(source, /encoding https:\/\/link\.todayweather\.ai\/open\?fallback=store\n/);
  const viewBox = /APP_QR_VIEWBOX = "([^"]+)"/.exec(source)[1];
  const path = [...source.slice(source.indexOf('APP_QR_PATH ='), source.indexOf('export function')).matchAll(/"([^"]+)"/g)]
    .map((match) => match[1]).join('');
  const svg = readFileSync(join(landing, 'assets/store-qr.svg'), 'utf8');
  assert.equal(/viewBox="([^"]+)"/.exec(svg)[1], viewBox);
  assert.equal(/<path d="([^"]+)"/.exec(svg)[1], path);
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    const items = html.slice(html.indexOf('<ul class="platforms">'), html.indexOf('</ul>', html.indexOf('<ul class="platforms">')))
      .match(/<li[^>]*>/g);
    assert.deepEqual(items, ['<li>', '<li>', '<li>', '<li class="scan">'], `${page}: the QR is the fourth summary item`);
    assert.match(html, /<li class="scan">.*src="(?:\.\.\/)+assets\/store-qr\.svg"/, page);
  }
  // Shown only on wide windows with a mouse or trackpad; hidden everywhere else.
  const css = readFileSync(join(landing, 'landing.css'), 'utf8');
  const shows = [...css.matchAll(/\.scan \{ display: block; \}/g)];
  assert.match(css, /^\.scan \{ display: none; \}$/m);
  assert.equal(shows.length, 1);
  const query = css.lastIndexOf('@media', shows[0].index);
  assert.equal(css.slice(query, css.indexOf('{', query)).trim(), '@media (min-width: 64rem) and (hover: hover) and (pointer: fine)');
  let depth = 0;
  let end = css.indexOf('{', query);
  for (; end < css.length; end += 1) {
    if (css[end] === '{') depth += 1;
    if (css[end] === '}' && --depth === 0) break;
  }
  assert.ok(shows[0].index < end, 'the display rule sits inside that media query');
});

test('every open action uses the plain /open link', () => {
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    const actions = attribute(html, /<a class="primary" href="([^"]+)"[^>]*>/g);
    assert.ok(actions.length >= 1, page);
    assert.deepEqual([...new Set(actions)], ['https://link.todayweather.ai/open'], page);
    assert.match(html, /<li><h3>웹앱<\/h3>/, `${page}: the WebApp summary title stays unlinked`);
  }
});

test('the share image, touch icon and root files are present', () => {
  const site = 'https://todayweather.ai/';
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    const image = attribute(html, /<meta property="og:image" content="([^"]+)">/g);
    const icon = attribute(html, /<link rel="apple-touch-icon" href="([^"]+)">/g);
    assert.equal(image.length, 1, `${page}: og:image`);
    assert.equal(icon.length, 1, `${page}: apple-touch-icon`);
    for (const url of [...image, ...icon]) {
      assert.ok(url.startsWith(site), url);
      assert.ok(existsSync(join(landing, 'root', url.slice(site.length))), url);
    }
  }
  for (const name of ['robots.txt', 'sitemap.xml', 'favicon.ico']) {
    assert.ok(existsSync(join(landing, 'root', name)), name);
  }
});

// Messengers such as KakaoTalk cache link previews by image URL, so a changed
// share image must get a new name: the name carries its content hash.
test('the share image name carries its content hash', () => {
  for (const page of pages) {
    const [url] = attribute(readFileSync(page, 'utf8'), /<meta property="og:image" content="([^"]+)">/g);
    const match = /\/og\/[a-z-]+-([0-9a-f]{8})\.png$/.exec(url);
    assert.ok(match, `${page}: og:image ${url} has no content hash`);
    const file = join(landing, 'root', new URL(url).pathname.slice(1));
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 8), match[1], `${page}: rename ${url} after changing the image`);
  }
});

test('each landing platform action has a stable analytics target and placement', () => {
  const html = readFileSync(join(landing, 'ko/index.html'), 'utf8');
  const targets = [...html.matchAll(/data-cta="([^"]+)" data-placement="([^"]+)"/g)]
    .map(([, target, placement]) => [target, placement]);
  assert.deepEqual(targets, [
    ['open', 'hero'], ['place', 'chart'], ['webapp', 'platforms'],
    ['app_store', 'platforms'], ['google_play', 'platforms'], ['open', 'closing'],
  ]);
});

test('the Korean landing hero shows the December winter glove campaign while retaining evergreen assets', () => {
  const html = readFileSync(join(landing, 'ko/index.html'), 'utf8');
  assert.match(html, /<h1[^>]*>어제도 손이 시렸는데,\s*<br>\s*오늘은 장갑 챙길까\?<\/h1>/);
  assert.match(html, /어제 같은 시각과 오늘 아침 기온을 나란히 보세요\./);
  assert.match(html, /src="\.\.\/assets\/winter-hourly\.webp"/);
  assert.ok(existsSync(join(landing, 'assets/winter-hourly.webp')), 'winter-hourly.webp exists');
  assert.ok(existsSync(join(landing, 'assets/ios-hourly.webp')), 'evergreen ios-hourly.webp retained for seasonal reversion');
});

test('all landing pages forbid inline scripts, inline styles, and weather API calls', () => {
  assert.deepEqual(pages, [...siteRoutes.values()].sort());
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    assert.doesNotMatch(html, /<script[\s>]/i, `${page}: no inline or static script tags`);
    assert.doesNotMatch(html, /<style[\s>]/i, `${page}: no inline style tags`);
    assert.doesNotMatch(html, /\sstyle=/i, `${page}: no inline style attributes`);
    assert.doesNotMatch(html, /todayweather\.wizardfactory\.net/i, `${page}: no weather API call`);
    assert.equal(html.split('<!-- landing-analytics -->').length, 2, `${page}: one analytics marker`);
    assert.ok(html.includes('<!-- landing-preferences -->'), `${page}: preference marker`);
  }
});

test('sitemap.xml and canonical/og:url tags match the published Korean landing routes', () => {
  const sitemap = readFileSync(join(landing, 'root/sitemap.xml'), 'utf8');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, [
    'https://todayweather.ai/',
    'https://todayweather.ai/ko/compare/',
    'https://todayweather.ai/ko/widget/',
  ]);
  for (const [route, page] of siteRoutes) {
    const html = readFileSync(page, 'utf8');
    const url = `https://todayweather.ai${route}`;
    assert.deepEqual(attribute(html, /<link rel="canonical" href="([^"]+)">/g), [url], page);
    assert.deepEqual(attribute(html, /<meta property="og:url" content="([^"]+)">/g), [url], page);
  }
});

test('the Korean comparison page (/ko/compare/) meets #3380 copy, link, and review rules', () => {
  const html = readFileSync(join(landing, 'ko/compare/index.html'), 'utf8');
  assert.match(html, /<title>오늘 날씨, 어제랑 비교하면\? 시간별 기온 차이 · 오늘날씨<\/title>/);
  assert.match(html, /<meta name="description" content="오늘 아침은 어제보다 얼마나 추울까요\? 오늘날씨에서 어제와 오늘 날씨를 시간별 기온 차트로 비교하고 저녁 예보까지 확인하세요\.">/);
  assert.match(html, /<h1[^>]*>어제 입은 옷,\s*(?:<br>\s*)?오늘도 입을까요\?<\/h1>/);
  assert.match(html, /오늘 아침은 어제보다 추울까요\? 시간별 예보에서 어제와 오늘 같은 시각의 기온을 나란히 보고 옷차림을 정해 보세요\./);
  assert.match(html, /<a class="primary" href="https:\/\/link\.todayweather\.ai\/open" data-cta="open" data-placement="hero">오늘날씨 열기/);
  for (const step of [
    '시간별 예보에 어제 기온이 함께 그려집니다.',
    '같은 시각끼리 비교합니다. 어제 오후 2시와 오늘 오후 2시.',
    '일별 예보에서 하루 기온 범위를 봅니다.',
  ]) {
    assert.ok(html.includes(step), `missing comparison step: ${step}`);
  }
  for (const [label, body] of [
    ['어제와 비교', '시간별 예보에 어제 기온 표시.'],
    ['위젯과 알림', '아이폰 홈 화면 위젯, 안드로이드 위젯, 요일·시간을 정한 날씨 알림과 악천후 알림.'],
    ['자료', '국내 예보는 기상청, 대기질은 에어코리아.'],
    ['화면', '필요한 것부터, 한 화면에.'],
    ['가격', '무료, 광고 표시, 인앱 구매 없음.'],
  ]) {
    assert.ok(html.includes(`<dt>${label}</dt>`), `missing checklist label: ${label}`);
    assert.ok(html.includes(body), `missing checklist body for ${label}: ${body}`);
  }
  const reviewHeadings = [...html.slice(html.indexOf('id="reviews"'), html.indexOf('</section>', html.indexOf('id="reviews"'))).matchAll(/<h3>([^<]+)<\/h3>/g)]
    .map((m) => m[1]);
  assert.deepEqual(reviewHeadings, [
    '어제와 비교하니 바로 와닿아요',
    '오늘 뭘 입을지 정하기 쉬워요',
  ]);
  assert.ok(html.includes('내일 아침, 어제와 비교해 보세요.'));
  assert.match(html, /href="\/ko\/widget\/"/);
  assert.match(html, /href="\/"/);
});

test('the Korean widget page (/ko/widget/) and cross-links meet #3381 requirements', () => {
  const mainHtml = readFileSync(join(landing, 'ko/index.html'), 'utf8');
  const widgetsSection = mainHtml.slice(mainHtml.indexOf('id="widgets"'), mainHtml.indexOf('</section>', mainHtml.indexOf('id="widgets"')));
  assert.match(widgetsSection, /href="\/ko\/widget\/"/, 'main page #widgets links to /ko/widget/');

  const html = readFileSync(join(landing, 'ko/widget/index.html'), 'utf8');
  assert.match(html, /<title>어제와 비교하는 날씨 위젯 · 오늘날씨<\/title>/);
  assert.match(html, /<meta name="description" content="아이폰 홈 화면에서 시간별 예보와 어제 같은 시각 기온을 함께 보세요\. 작은 크기와 중간 크기, 세 가지 디자인\.">/);
  assert.match(html, /<h1[^>]*>홈 화면에서 어제와 비교하세요\.<\/h1>/);
  assert.match(html, /아이폰에서 중간 크기 '기온 곡선' 위젯을 길게 누르세요\. '위젯 편집'에서 '시간대별 예보'를 켜면 어제와 오늘 기온이 한눈에 보입니다\./);
  assert.match(html, /<a class="primary" href="https:\/\/link\.todayweather\.ai\/open" data-cta="open" data-placement="hero">오늘날씨 열기/);
  for (const required of [
    '작은 크기',
    '중간 크기',
    '클래식 컬러',
    '아침 하늘',
    '기온 곡선',
    '위젯마다 지역을 따로 정할 수 있습니다.',
    'iOS 17 이상',
    '위젯 대신 알림을 받아도 됩니다. 요일과 시간을 정해 두면 날씨를 알려 드립니다.',
    '현재 날씨, 예보, 시계와 날씨, 대기질 네 가지 위젯',
    '시간별 기온을 어제 같은 시각과 곡선으로 겹쳐 보는 비교는 앱과 웹앱에서 볼 수 있습니다.',
    '아이폰 위젯은 미세먼지 등급을 함께 표시하고, 안드로이드에는 대기질 위젯이 따로 있습니다.',
    '초미세먼지·미세먼지·오존의 세부 수치와 측정소 정보',
    '내일 아침, 어제와 비교해 보세요.',
  ]) {
    assert.ok(html.includes(required), `missing widget copy: ${required}`);
  }
  assert.doesNotMatch(html, /미세먼지는 앱과 웹앱에서 확인하세요\./, 'must not claim widgets omit air quality when ios/v2.1.0 and android/v2.1.0 display it');
  assert.match(html, /href="\/ko\/compare\/"/);
  assert.match(html, /href="\/"/);
  assert.ok(existsSync(join(landing, 'assets/ios-widget-designs.webp')), 'three designs capture exists');
  assert.ok(existsSync(join(landing, 'assets/ios-widget-home.webp')), 'iPhone home screen capture exists');

  const readme = readFileSync(join(landing, 'README.md'), 'utf8');
  assert.ok(readme.includes('ios-widget-designs.webp'), 'README documents ios-widget-designs.webp');
  assert.ok(readme.includes('ios-widget-home.webp'), 'README documents ios-widget-home.webp');
  assert.ok(readme.includes('ios/v2.1.0'), 'README records checked iOS app version');

  const deeplinkSpec = readFileSync(join(root, 'specs/deeplink.md'), 'utf8');
  assert.ok(deeplinkSpec.includes('landing_compare'), 'specs/deeplink.md documents landing_compare');
  assert.ok(deeplinkSpec.includes('landing_widget'), 'specs/deeplink.md documents landing_widget');
});

test('the checked-in pages have no link to a generated page', () => {
  assert.deepEqual(MARKETING_PAGES.map(({address, source}) => [address, join(root, source)]), [...siteRoutes]);
  for (const [address, page] of siteRoutes) {
    const html = readFileSync(page, 'utf8');
    for (const [target] of newLinks) assert.ok(!html.includes(target), `${page}: ${target} belongs to the linked form`);
    assert.equal(documentForm(html, address), 'unlinked');
  }
});

test('the linked form adds the three links to the page menu and nothing else but the structured data of the home page', () => {
  const added = newLinks.map(([address, label]) => `<a href="${address}">${label}</a>`).join('');
  for (const [address, page] of siteRoutes) {
    const source = readFileSync(page, 'utf8');
    const linked = linkPage(source, address);
    const menus = [...linked.matchAll(/<nav aria-label="페이지 메뉴">(.*?)<\/nav>/g)].map((match) => match[1]);
    assert.equal(menus.length, 1, page);
    assert.ok(menus[0].endsWith(added), `${page}: the menu ends with the new links`);
    const blocks = linked.match(jsonLd) ?? [];
    assert.equal(blocks.length, address === '/' ? 1 : 0, `${page}: structured data`);
    const rest = blocks.reduce((html, block) => html.replace(`  ${block}\n`, ''), linked.replace(added, ''));
    assert.equal(rest, source, `${page}: everything else is as checked in`);
    assert.equal(linkPage(source, address), linked, `${page}: the same bytes again`);
    assert.equal(documentForm(linked, address), 'linked');
  }
  assert.deepEqual([...linkedPages((path) => readFileSync(join(root, path), 'utf8'))],
    [...siteRoutes].map(([address, page]) => [address, linkedForm(page)]));
});

test('the structured data of the linked home page states facts that the page shows', () => {
  const source = readFileSync(siteRoutes.get('/'), 'utf8');
  const linked = linkPage(source, '/');
  const blocks = [...linked.slice(0, linked.indexOf('</head>')).matchAll(jsonLd)].map((match) => JSON.parse(match[1]));
  assert.deepEqual(blocks, [identity]);
  assert.equal(linked.match(/<script/g).length, 1);
  const [organization, website] = identity['@graph'];
  const footer = source.slice(source.indexOf('<footer'));
  assert.ok(footer.includes(organization.name) && footer.includes(`mailto:${organization.email}`));
  assert.ok(source.includes(`<meta property="og:site_name" content="${website.name}">`));
});

test('the transform refuses a source it does not know', () => {
  const source = readFileSync(siteRoutes.get('/'), 'utf8');
  const menu = /<nav aria-label="페이지 메뉴">.*?<\/nav>/.exec(source)[0];
  for (const [name, html, address = '/'] of [
    ['no menu', source.replace(menu, '')],
    ['two menus', source.replace(menu, menu + menu)],
    ['a linked page', linkedForm(siteRoutes.get('/'))],
    ['a link of its own', source.replace('</main>', '<a href="/ko/guide/">x</a></main>')],
    ['a script', source.replace('</main>', '<script>1</script></main>')],
    ['two heads', source.replace('</head>', '</head></head>')],
    ['an unknown address', source, '/ko/other/'],
    ['the page of another address', source, '/ko/compare/'],
  ]) assert.throws(() => linkPage(html, address), Error, name);
});

test('a page is linked completely in its menu or not at all', () => {
  const home = linkedForm(siteRoutes.get('/'));
  const compare = linkedForm(siteRoutes.get('/ko/compare/'));
  const guide = '<a href="/ko/guide/">날씨 가이드</a>';
  const [block] = home.match(jsonLd) ?? [''];
  for (const [name, html, address] of [
    ['a missing link', compare.replace(guide, ''), '/ko/compare/'],
    ['a link outside the menu', compare.replace(guide, '').replace('</main>', `${guide}</main>`), '/ko/compare/'],
    ['a repeated link', compare.replace('</main>', `${guide}</main>`), '/ko/compare/'],
    ['another label', compare.replace('날씨 가이드</a>', '가이드</a>'), '/ko/compare/'],
    ['another target', compare.replace('"/ko/guide/"', '"/ko/guide/uv-index/"'), '/ko/compare/'],
    ['a target in English', compare.replace('"/ko/guide/"', '"/en/guide/"'), '/ko/compare/'],
    ['no structured data on the home page', home.replace(block, ''), '/'],
    ['structured data twice', home.replace(block, block + block), '/'],
    ['structured data in the body', home.replace(block, '').replace('</main>', `${block}</main>`), '/'],
    ['a changed fact', home.replace('"name":"오늘날씨"', '"name":"내일날씨"'), '/'],
    ['structured data on a sub-page', compare.replace('</head>', `${block}</head>`), '/ko/compare/'],
    ['structured data without links', readFileSync(siteRoutes.get('/'), 'utf8').replace('</head>', `${block}</head>`), '/'],
    ['another script', home.replace('</head>', '<script src="/x.js"></script></head>'), '/'],
    ['an inline script', compare.replace('</main>', '<script>1</script></main>'), '/ko/compare/'],
  ]) assert.throws(() => documentForm(html, address), Error, name);
});

test('a linked page has no further link to a new page, however it is written', () => {
  for (const [address, page] of siteRoutes) {
    const html = linkedForm(page);
    const add = (part) => html.replace('</main>', () => `${part}</main>`);
    for (const [name, link] of [
      ['double quotes', '<a href="/ko/guide/">x</a>'],
      ['single quotes', "<a href='/ko/guide/'>x</a>"],
      ['no quotes', '<a href=/ko/guide/>x</a>'],
      ['a character reference', '<a href="&#47;ko/guide/">x</a>'],
      ['a full address', "<a href='https://todayweather.ai/ko/guide/'>x</a>"],
      ['a template', "<template><a href='/ko/guide/'>x</a></template>"],
    ]) assert.throws(() => documentForm(add(link), address), Error, `${address}: ${name}`);
    // A comment is no link.
    assert.equal(documentForm(add('<!-- see "/ko/guide/" -->'), address), 'linked');
  }
});

test('the three pages of a package have one form', () => {
  const sources = [...siteRoutes].map(([address, page]) => [address, readFileSync(page, 'utf8')]);
  const linked = sources.map(([address, html]) => [address, linkPage(html, address)]);
  assert.equal(packageForm(new Map(sources)), 'unlinked');
  assert.equal(packageForm(new Map(linked)), 'linked');
  // The union of these documents has all three links.
  assert.throws(() => packageForm(new Map([linked[0], sources[1], linked[2]])), /one form/);
  assert.throws(() => packageForm(new Map(linked.slice(0, 2))), /three/);
});
