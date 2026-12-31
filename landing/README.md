# Korean landing page

Run `npm run generate:tokens` at the repository root, then open
[the Korean page](ko/index.html) in a browser. The page uses the public token
stylesheet and a subset of the WebApp's Pretendard font. It runs without
JavaScript, analytics or weather requests. Distribution routing, language
negotiation and translated content are covered by the [release plan](../plans/landing.md).

`npm run test:landing` generates the tokens, reads the subset font's character
map and checks it against the page text, and checks that every referenced file
exists.

The Korean main page is published at `https://todayweather.ai/` until the locale
routes ship, so its canonical link and `og:url` name the root. Korean sub-pages
live under `ko/compare/index.html` (`/ko/compare/`) and `ko/widget/index.html`
(`/ko/widget/`); each declares its own canonical URL and `og:url` and is listed
in `root/sitemap.xml`. CloudFront `viewer-request` routing in
[`infra/landing/route-request.js`](../infra/landing/route-request.js) rewrites
these two sub-pages and the addresses of the [generated pages](#static-site-build)
to their `index.html` objects and redirects trailing-slash-free aliases (`301`)
while preserving query strings. A page that doesn't exist stays an error
(`403`/`404`).
Release packaging rewrites the relative asset paths. For the linked form it also
adds the links below.

## Release forms

The checked-in pages never link to the generated pages. The release tool adds the
links when it is asked for the `linked` form, so the pages can also be released
without them:

| Form | Difference from the checked-in text |
| --- | --- |
| `unlinked` | None |
| `linked` | Three links at the end of the page menu: `/ko/weather/`, `/ko/guide/`, `/ko/help/`. `Organization` and `WebSite` JSON-LD on the home page |

[`landing-links.mjs`](../scripts/landing-links.mjs) holds the change,
[`landing-package.mjs`](../scripts/landing-package.mjs) the files and headers of a
package, and [`landing-release.mjs`](../scripts/landing-release.mjs) the commands.
To see a form, run this from the repository root. It needs no network:

```bash
LANDING_GA_ID="" node scripts/landing-release.mjs preview --commit "$(git rev-parse HEAD)" --form linked --out /tmp/landing-preview
python3 -m http.server 8080 --bind 127.0.0.1 --directory /tmp/landing-preview/site
```

In the linked form the menu takes one more row on phones (two more on the home page).
At 360 × 800 and 1280 × 800 the main button stays visible and usable on all three
pages. At 320 × 640 the open consent panel covers it until the reader scrolls or
answers; without links that happens on `/ko/widget/` only. All menu links stay
visible at the top, and a scroll of 160 px uncovers the whole button. Moving the
button above the panel would need a smaller hero or panel, not only another menu
layout.

The commit only names the asset folder here; the preview uses the files on disk.
Upload and restore follow the [runbook](../docs/operations/landing-deploy.md).

## Font

`assets/landing-sans.woff2` holds only the characters the pages render, about
90 KB against 2 MB for the full variable font. It covers both release forms.
After editing page copy or the added links, run
`python3 scripts/landing-font-subset.py` with Node.js 22 on the PATH. It needs
`fonttools` 4.60.2 and `brotli` 1.2.0, as in the
[landing workflow](../.github/workflows/landing.yml): that workflow builds the font
again and compares its bytes. Pretendard reserves its name
under the SIL OFL 1.1, so the subset is named TW Landing Sans. The script
copies the license to `assets/landing-sans-OFL.txt`, which is published beside
the font. Image alternative text is not part of the subset: it shows only when
an image fails and then uses the fallback fonts.

## Root files

`root/` holds files served from the site root: `robots.txt`, `sitemap.xml`,
`favicon.ico`, `apple-touch-icon.png` and the share image `og/ko-<hash>.png`
(1200 × 630, rendered from the hero copy and hourly capture). The page's
Open Graph and icon tags point at these production URLs. The share image name carries the first eight hex digits of its SHA-256, because messengers such as KakaoTalk cache link previews by image URL; a changed image needs a new name, and the landing check enforces it. The WebApp shows the same preview for shared `link.todayweather.ai` links: `web/index.html` repeats these words and `web/public/icons/` holds copies of the share image, the page icon and the touch icon. Change them together; `web/test/link-preview.test.ts` fails otherwise.

## Icons and store QR

The page icon, `favicon.ico` (16, 32 and 48 px) and the share image use the
store app icon, [`icon-1024.png`](../ios/TodayWeather/Assets.xcassets/AppIcon.appiconset/icon-1024.png),
masked to rounded corners (22.37 % radius). `apple-touch-icon.png` stays square
because iOS applies its own mask. `assets/store-qr.svg` is the WebApp's desktop
QR ([`AppQrCode.tsx`](../web/src/AppQrCode.tsx)) for
`https://link.todayweather.ai/open?fallback=store`; the landing check fails if
the two drift apart. It is shown only on wide windows with a mouse or trackpad.

## Product captures

| Landing asset | Source | Visible evidence |
| --- | --- | --- |
| Hourly chart (evergreen) | [iOS current location (2026-11-17)](https://github.com/WizardFactory/TodayWeather/blob/8b5e7e168692122ee21f4ec475d410e753a6dbf2/docs/user/ios-app/screenshots/03-current-location.png) | Crop at (0, 742), 720 × 492 from commit `8b5e7e168`. Midnight, the two series and the legend remain visible. Retained as `assets/ios-hourly.webp` for seasonal reversion. |
| Hourly chart (December winter campaign, #3331) | [iOS current location (2026-11-22 10:01 KST)](../docs/user/ios-app/screenshots/03-current-location.png) | Crop at (0, 646), 720 × 486 (`assets/winter-hourly.webp`). Seoul Myeongdong `-1.1°`, feels like `-4°`, yesterday `+0.6°`; 6시 (`-5°` vs `-4°`), 9시 (`-4°` vs `-3°`), both series and the legend remain visible. |
| Daily chart | [Android daily forecast](../docs/user/android-app/screenshots/09-daily.png) | Crop at (0, 746), 720 × 530. The current dot, both temperature bounds and adjacent days remain visible. |
| iOS widget | [Temperature Curve on the iPhone simulator](../docs/user/ios-app/widgets/screenshots/curve-hourly-comparison.png) | Hourly forecast and previous-day comparison from the November 19, 2026 style update on the iPhone 16 simulator (iOS 26.5, Korean) using synthetic seeded Seoul weather and native `ios/WeatherWidget` (same widget code as released `ios/v2.1.0`). Lossy WebP at quality 90 (`assets/ios-widget.webp`, 1050 × 510). |
| iOS widget home screen (#3381) | [Small widgets with medium Temperature Curve on the iPhone 16 simulator](../docs/user/ios-app/widgets/screenshots/styles-hourly.png) | Crop at (0, 0), 553 × 956 (`assets/ios-widget-home.webp`, WebP quality 90). Captured November 19, 2026 on the iPhone 16 simulator (iOS 26.5, Korean) with synthetic seeded Seoul weather (`8°`, `12°/8°`) using native `ios/WeatherWidget` (identical widget code to released `ios/v2.1.0`); shows the medium 기온 곡선 hourly comparison widget (`예보` vs `전날 같은 시각`) on the Home Screen. Reuses the existing simulator capture set alongside `assets/ios-widget.webp` because physical-device capture requires separate per-run authorization; can be swapped in place if live-weather physical iPhone captures are taken later. |
| iOS widget three designs (#3381) | [Three medium widgets on the iPhone 16 simulator](../docs/user/ios-app/widgets/screenshots/styles-medium.png) | Crop at (0, 82), 553 × 874 (`assets/ios-widget-designs.webp`, WebP quality 90). Captured November 19, 2026 on the iPhone 16 simulator (iOS 26.5, Korean) with synthetic seeded Seoul weather using native `ios/WeatherWidget` (identical widget code to released `ios/v2.1.0`); shows all three designs (`클래식 컬러`, `아침 하늘`, `기온 곡선`) in one Home Screen image. |
| iOS widget edit controls (#3381) | [Widget edit sheet on the iPhone 16 simulator](../docs/user/ios-app/widgets/screenshots/settings.png) | Crop at (44, 240), 632 × 300 (`assets/ios-widget-edit.webp`, WebP quality 90). Captured November 18, 2026 on the iPhone 16 simulator (iOS 26.5, Korean) with the widget capture host; cropped below the host's placeholder icon to show the real iOS `위젯 편집` controls (`지역` and enabled `시간대별 예보` switch) matching `ios/v2.1.0` `WeatherConfiguration.swift`. |
| Android widget | [City clocks on Galaxy S21+](../docs/user/android-app/widgets/screenshots/place-clocks.png) | New York Blue Hour widget from the November 20 guide update (`android/v2.1.0` `WeatherWidgets.kt`). Crop at (0, 530), 967 × 518. |
| WebApp, desktop | `https://app.todayweather.ai/weather/seoul/hourly` on November 24, 2026 | 1360 × 1250 viewport at 2×, scrolled to the hourly card, cropped to 1222 px and scaled to 2040 × 1833. Live Seoul data. The hourly forecast, the previous-day series and the 18-day range chart are visible together. Captured in light and dark themes. |
| WebApp, phone | Same address at a 390 × 844 viewport at 2× | Top 1102 px (780 × 2204): current conditions, the comparison with yesterday and the hourly card. Shown below 640 px. Captured in light and dark themes. |

The native chart captures exist only in the light theme. In dark mode the page
dims them and fades only the icon rows at the scrolled edges of the hourly
chart, leaving the legend and the temperature lines untouched.

The storefront [review synthesis](../docs/evidence/research/landing-store-voice-2026-11-21.md)
explains the choice of the outfit, hourly comparison and daily range examples
and lists the review excerpts quoted in the reviews section. Each excerpt is
verbatim, unattributed to a person, and labelled with its store only.
The first layout uses the shared display weight and size as the basis for a
locally scaled heading. Check reuse across the remaining languages before
adding a shared marketing typography role. Country, unit and formatting rules
belong to the product locale contract in the [landing spec](../specs/landing.md).

The hero and Seoul forecast links use the [public link contract](../specs/deeplink.md). Native handoff and rollout verification are tracked in [#3098](https://github.com/WizardFactory/TodayWeather/issues/3098).

## Landing measurement

The release tool rewrites the asset URLs and renders each page with
[`render.mjs`](src/analytics/render.mjs). Set `LANDING_GA_ID` in its environment to
select the landing web stream. With an empty ID the render omits the
preferences and script. The consent notice and controls render in a single
language (`ko`, `en`, or `ja`) selected from browser preferences (falling back
to `<html lang>` / Korean). Every region requires an explicit grant.

Only landing HTML routes (`/`, `/index.html`, and `/ko/*`) need the landing-specific
consented GA4 response headers. Use a separate header policy for them and preserve the
default policy on other paths (`/app-ads.txt`, `/ads.txt`, `/mobile/*`).
The first rollout and its verification are tracked in [#3288](https://github.com/WizardFactory/TodayWeather/issues/3288).

### Seasonal campaign UTM parameters and reversion (#3331, #3380, #3381)

- `assets/landing-analytics.js` allows `utm_campaign` values `landing`, `winter_2026_12`, `yesterday_search_2026_12`, and `yesterday_dg_2026_12`, and `utm_content` values `gloves`, `daycare`, `snow`, `compare`, `widget`, `number`, and `simple`, alongside `utm_source` (`google`, `todayweather.ai`) and `utm_medium` (`cpc`, `web`). Unlisted parameters continue to be stripped before loading `gtag/js`.
- Korean sub-pages (`/ko/compare/`, `/ko/widget/`) use the same `landing/src/analytics/render.mjs` pipeline after rewriting relative asset paths (`../../assets/` and `../../landing.css` / `../../../packages/design-tokens/generated/tokens.css`) to `/landing-assets/<release>/`, and require publishing `infra/landing/route-request.js` as the `viewer-request` CloudFront Function so `/ko/compare/` and `/ko/widget/` resolve to their S3 `index.html` objects while unknown paths continue to return `403`/`404`.
- Widget statements on `/ko/widget/` were verified against released `ios/v2.1.0` (`ios/WeatherWidget/`) and `android/v2.1.0` (`android/app/src/main/java/net/wizardfactory/todayweather/widget/`): iOS widgets display the air-quality grade badge on all sizes and designs, and Android ships four widgets (`현재 날씨`, `예보`, `시계와 날씨`, `대기질`) including optional yesterday comparison on `현재 날씨` and daily `예보`/`시계와 날씨`.
- `root/og/ko-d785e0ab.png` and `assets/ios-hourly.webp` stay evergreen so reverting after winter is straightforward:
  1. In `ko/index.html`, restore the full hero `<section class="hero wrap">` intro and `<figure class="forecast">` card from baseline commit `324f92c3fe190188a7f446e36549744f9b6db890` (`git checkout 324f92c3fe190188a7f446e36549744f9b6db890 -- landing/ko/index.html`, or restore `<h1 id="intro">`, supporting `<p>`, `<div class="reading">` to `11.5°` / `구름많음` / `어제보다 +3°`, and `<img class="chart" width="720" height="492" src="../assets/ios-hourly.webp" alt="오늘 11월 17일 자정을 지나는 시간별 차트. 오전 6시는 오늘 11도, 어제 9도입니다. 파란색은 당일, 회색은 전일 기온입니다.">`). Do not swap `src` alone, or winter temperatures, dimensions (`486` vs `492`), and alt text would remain stale.
  2. In `scripts/verification/landing-page.test.mjs`, remove or replace the December winter assertion block (`'the Korean landing hero shows the December winter glove campaign while retaining evergreen assets'`) to match the restored evergreen copy/image.
  3. Regenerate `assets/landing-sans.woff2` (`python3 scripts/landing-font-subset.py`), then run `npm run generate:tokens && npm run test:landing` (`0` failures) before a release.
- For the full step-by-step operator deployment, CloudFront `viewer-request` / CSP behavior, live verification, and rollback procedure, follow the [landing deployment runbook](../docs/operations/landing-deploy.md).

## Static site build

From the repository root, `npm run build:site` generates the design tokens and
rebuilds `site-dist/`. The source build produces the help, about and updates
pages, the guide index and the eight weather guides in seven languages, the English
`404.html`, the stylesheet, `sitemap.xml` and `manifest.json`. `npm run test:site` type-checks
the build, runs its unit tests and checks the generated tree and landing
workflow. The marketing pages still use `npm run test:landing`.
The source build also gives an empty city index in each of the seven languages, without any request.

The WebApp may link to `/ko/weather/` only, or to none of the new sections. The
marketing pages link to `/ko/weather/`, `/ko/guide/` and `/ko/help/` together,
or to none of them. Any other combination is refused. Before such a link is
published, `scripts/site-target-check.mjs` requests the page and compares its
canonical address and heading with the fixed list in `scripts/site-links.mjs`.
If you change one of these headings, change that list too: `npm run test:site`
compares it with the built pages, and the landing workflow runs the offline
tests of the check before it installs packages.

Register page providers in [`site/pages.ts`](site/pages.ts). Providers supply
page data and a body renderer. The build supplies the shared shell, navigation
and language links from the manifest. Run
[`checkTree`](site/check-tree.ts) on the exact tree intended for publication.
The hourly publisher ([`site/publish.ts`](site/publish.ts)) does that before it
writes. If validation fails, it writes no answer and no public file, only the run
summary. The [runbook](../docs/operations/landing-deploy.md#10-hourly-publication-of-the-generated-pages)
says how the job is started, checked and stopped.

[Landing site build and routing](../docs/architecture/landing-site.md) shows how
the build, the checks and the public routes fit together.

### Sitemap and structured data

[`site/sitemap.ts`](site/sitemap.ts) writes `sitemap.xml` from two inputs: the
manifest, and the marketing pages listed in
[`root/sitemap.xml`](root/sitemap.xml). A caller of `buildSite` or `checkTree`
passes the text of that file as `marketingSitemap`; neither function reads it on
its own. To list another marketing page, edit `root/sitemap.xml`. Keep its
entries to an address only, because the build doesn't know when a marketing page
was released. `404.html` is never listed.

| Page in the sitemap | `lastmod` | Language versions |
| --- | --- | --- |
| Marketing page, such as `/ko/compare/` | none | none |
| City, such as `/ko/weather/seoul/` | observation time | none |
| City index, such as `/en/weather/` | none | seven, and `x-default` |
| Guide index, guide, help, about, updates | the page's own date | seven, and `x-default` |

With all 62 cities the file has 156 addresses. `npm run build:site` makes no city
pages, so its file has 94.

[`site/structured-data.ts`](site/structured-data.ts) adds JSON-LD to the page
head. A city, guide, help, about or updates page has a `BreadcrumbList` with the
names a reader sees in the header and the main heading:

- `/ko/weather/seoul/`: brand, Korean city index, Seoul.
- `/en/weather/london/`: English city index, London. Outside Korean the brand
  links to the city index too, so that address appears once, under the index's
  name.
- `/en/guide/uv-index/`: brand, guide index, the guide.

A help page also has a `FAQPage`. Each heading is a question and the paragraphs
below it are the answer, without the links. The body and the answers come from
one list in [`site/templates/help.ts`](site/templates/help.ts), so change the
text there or in its catalogs. Indexes and `404.html` have no structured data.
`checkTree` compares both blocks with the visible page, and the sitemap with the
manifest, and refuses every other script.

After `npm run build:site`, `site-dist/sitemap.xml` and the pages can be read as
files. To follow the links between pages in a browser, serve the folder, for
example with `python3 -m http.server --bind 127.0.0.1 --directory site-dist 8080`,
and open `http://127.0.0.1:8080/en/help/`. That server doesn't run the routing
function; `npm run test:landing` tests it.

### Content pages

The text is in `site/content/<language>/`, one file per page, and the page
markup is in `site/templates/`. The help pages print the WebApp's own help text
from `web/src/i18n/`, so change it there. External addresses are in
[`site/content/sources.ts`](site/content/sources.ts).

- The guides are ready in all seven languages. `guides` in
  [`site/content/index.ts`](site/content/index.ts) needs every language and
  topic, so a missing one fails the type check. The tests also check that
  `pendingGuideLanguages` stays empty.
- Grade ranges are in [`site/data/`](site/data). `npm run test:site` compares the
  PM10 and PM2.5 files with `server/lib/aqi.converter.js` and the UV file with
  `server/controllers/lifeIndexKmaController.js`. If a service threshold changes,
  update the data file and read the guide text again.
- The precipitation guides describe the daily values that
  `server/lib/VC/vcConverter.js` passes on for places outside Korea. A test runs
  that converter, and a change to any of these three files starts the landing
  workflow.
  The PM2.5 ranges of the US setting are the scale EPA used before 2024.
- These pages show no air quality readings, because no provider is cleared for
  them. The credits name the sources used in the apps and claim no permission.

`npm run build:site` reads each page's `lastmod` from the last commit of its own
text, template and data file and of the WebApp and site catalogs that its body
prints. A catalog edit therefore dates every page that uses that file, in that
language only. The shell, styles, shared block
markup and link addresses don't change the date. The updates pages list the
annotated `android/vX.Y.Z` and `ios/vX.Y.Z` tags and take the newest tag's date
if it is later. The build therefore needs the full Git history and tags. It
stops in a shallow clone and for a new content file that isn't committed yet.
Unit tests pass fixed `gitFacts` to `buildSite` instead.

### City pages

[`site/cities/`](site/cities/README.md) builds the city weather pages from the
city list in [`site/cities.json`](site/cities.json). Every language in the list
has a city index, which links to the city pages rendered in that run and can be
empty. The list has 62 cities in seven languages. Each city has one page, in its
own language, so a city page has no alternates. A city page's `lastmod` is the observation time of its weather. A city index has a null
`lastmod`: its links depend on the run, so no source gives it a date.
