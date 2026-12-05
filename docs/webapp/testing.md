# Web app test guide

How to check the static web PWA (`web/`) before a pull request or a release. Run every command from the repository root after `npm ci`. Record which checks actually ran; a check that could not run (missing browser, credential or network) is "not run", not "passed".

## 1. Build, types and unit tests

```bash
npm run typecheck
npm test                 # Vitest: web/test, packages/weather-core
npm run build:web        # web/dist, including the service-worker precache list
```

`web/test/i18n.test.ts` fails when a catalog in `web/src/i18n/` misses a key, changes a `{placeholder}` or keeps Korean text; `web/test/locale.test.ts` pins the country unit table and the regional date/number rules.

## 2. Browser tests

```bash
npm run test:e2e         # Playwright on the static preview with the production CSP
```

- The suite runs Chromium with the browser language pinned to `ko-KR` (`playwright.config.ts`). The document policy cases (`web/e2e/document-policy.spec.ts`, #3277) also run in WebKit and Firefox: `npx playwright install chromium webkit firefox` once. The preview serves the Bridge header state; those cases start their own previews in the state they test. Specs that test another language set their own `locale` (`web/e2e/i18n.spec.ts`).
- `web/e2e/global-setup.ts` stops the run when the artifact under test (`web/dist` unless `WEB_E2E_DIST` names another) is older than its sources; rebuild first.
- Fixtures (`web/e2e/fixtures.ts`) answer the public API and abort anything unrouted; the response echoes the requested air standard. They also route every Google ad host to a catch-all that records and aborts the request, and fail the test when anything reached it: the ad-free build requests no ad host on any page (#3277 BC-1, EL-9).
- Phone-layout regressions live in `web/e2e/mobile.spec.ts` (320 px); long translations in `web/e2e/i18n.spec.ts`.

### Ads test project

The ad code (#3277, `web/src/ads/`) is tested against a separate fixture ads build, never against the network:

```bash
npm run build:web:ads-fixture   # web/dist-ads-fixture: publisher ca-pub-0000000000000000, units of web/e2e/ads-fixture.json
npm run test:e2e:ads            # the ads suite on that build, results in test-results-ads/
```

- `playwright.config.ts` chooses the suite from the artifact's `release.json` `ads`: an ads artifact runs only `web/e2e/ads-*.spec.ts`, served under the Reduced header (the header state of the ads release); an ad-free one runs everything else under the Bridge header. `ads-policy.spec.ts` (CS-4) also runs in WebKit and Firefox.
- The stub ad script (`web/e2e/ads-stub.ts`) answers `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js*`. It records the page address at its load and at each `push`, with the `ins` attributes; it fills (a 250 px creative) or reports unfilled, can be delayed, held or failed, and can add a second-origin script, a frame, an inline style, an image and a connection (CS-4). The shipped client has no test mode.
- `npm run test:e2e:ads` sets `WEB_E2E_EXPECT=ads`: a run whose artifact's `release.json` `ads` differs from `WEB_E2E_EXPECT` (`ads` or `ad-free`) fails before any test is selected, so an accidentally ad-free fixture cannot pass as the ads suite.
- No test may reach an external host. The Web app workflow is the enforcement point: it runs every browser-test step through `scripts/web-e2e-offline.sh`, a Linux network namespace that leads nowhere (loopback and one dummy interface that drops everything, there so that browsers still report themselves online), after a step that prints its interfaces and routes, checks that Chromium, WebKit and Firefox report `navigator.onLine` there, and proves with `scripts/web-e2e-offline-proof.sh`, run inside it, that `curl` fails to connect to an ad host, an IPv4 and an IPv6 address (only curl's connection failures count; any other error fails the step). On a developer machine the tests run without that isolation, and the in-browser guards are the defence: the API and ad-script routes, the catch-all that records and aborts Google's ad hosts, and blocked service workers for every case that can load the ad script (the worker part of CS-5 runs on a page without a slot). Incident CI-3296-1 (PR #3296): in WebKit a page under a service worker fetched the real ad script past the stub route, because WebKit's routes do not see such requests.
- `scripts/web-build.mjs --out <dir> --ads fixture|none` builds into another directory (`npm run build:web:adfree` makes `web/dist-adfree`); `scripts/web-precache.mjs <dir>` and `scripts/web-static-preview.mjs --root <dir>` take the directory too. `web/dist` stays the deployment candidate's directory.
- The Web app workflow runs both suites. When a `master` push builds an ads candidate (release switch on), the ad-free suite runs on `web/dist-adfree` and the cases tagged `@candidate` also run on `web/dist` (`WEB_E2E_DIST=web/dist npx playwright test --grep @candidate`).

## 3. Layout check

Run it for any change that affects layout, CSS, text or translations:

```bash
npx playwright install chromium webkit msedge   # once; msedge installs Microsoft Edge
npm run build:web
npm run test:layout -- --json layout.json
```

| Class   | Sizes (CSS px)                                                                                                                             | Browsers                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| Phone   | the top-10 iPhone and top-10 Android sizes in the [specification](specification.md#supported-languages-and-screen-sizes) (320–440 px wide) | Chrome (Chromium), Safari (WebKit) |
| Tablet  | the top-10 tablet sizes (753–1334 px wide)                                                                                                 | Chrome, Safari                     |
| Desktop | the top-10 desktop screens (800–3440 px wide; viewport about 135 px shorter than the screen)                                               | Chrome, Safari, Edge               |

Every size runs in all UI languages (`ko`, `en`, `es`, `ja`, `de`, `pt`, `fr`) on ten views (hourly, daily, air, overview, locations, nationwide weather and air, warnings, settings, help), in the light theme, and in the dark theme for the hourly, air, nationwide-air and settings views in Korean and German. The script fails on:

- horizontal page overflow;
- text wider or taller than its box (ellipsis is allowed only for place names: the address line, the weather heading and the station picker);
- weather actions wrapping to a second row;
- on phones and tablets, form text under 16 px (iOS zooms into it) and icon targets under 44 px.

Options: `--classes phone,tablet,desktop`, `--langs ko,de`, `--workers 8`, `--shots <dir>` (screenshots of the hourly, air and settings views), `--base <url>` (an already running site). It blocks service workers so the fixtures answer every request (Playwright WebKit bypasses page routes for pages a service worker controls) and pins the clock to the fixture date.

For the three advertising placements, build the fixture artifact and run the layout check with `--ads`:

```bash
npm run build:web:ads-fixture
npm run test:layout -- --ads --release --json reports/ads-layout.json
```

The ads check serves a local fixture, blocks service workers and rejects public requests outside the fixtures. It scrolls to the weather, air and saved-places slots, verifies the stub requests and fills each slot, and checks the layout before the fill and after changing display settings. The `--release` flag fails if a browser for a selected device class cannot start. The ads check requires the local fixture and does not accept `--base`.

After an automated pass, review screenshots side by side (one image per view with all languages or sizes) for problems a measurement cannot see: overlapping chart labels, awkward line breaks, unreadable colours.

## 4. Live smoke

```bash
node scripts/web-live-smoke.mjs --json smoke.json
```

Checks the current build on a local preview against the real public API (read-only GETs) in `ko-KR`. Known upstream warnings are listed in the script; a new warning needs triage. Runbook: [static deployment](../../infra/web/static/README.md#live-smoke).

## 5. Not covered by automation

Real iPhones, Android phones and tablets, home-screen installs, notch safe areas, Firefox, native-speaker review of the translations ([open choices](implementation.md#translation-review)) and server-provided text in other languages (backend). Record them as not verified unless checked manually.

## Production design-system checks (#2649)

Token hooks run before development, type checking, tests and builds. `npm run test:design` verifies the canonical resolver and reference chart model. `web/test/display-preferences.test.ts` covers separate display storage, legacy migration and rollback; chart model tests preserve all supplied hours, null gaps, current observations, past days and numeric wind.

```bash
node scripts/web-layout-check.mjs --text-scale 1,1.5,2 --out reports/pwa-layout
node scripts/verification/pwa-design-check.mjs --edges --expanded --text-scale 1,1.3 --out reports/pwa-edges
```

The first command delegates to the production-CSP matrix: Chromium/WebKit × seven languages × mobile/tablet/desktop × light/dark × three text factors × weather/air/settings (756 renders). The edge pass adds 320px, touch landscape, compact height and fine-pointer short desktop profiles, including expanded wind/humidity. These factors enlarge the root size; they are not physical OS font-scale measurements. Axe and selected screenshots run in separate identical contexts with CSP bypass for tool injection; application CSP checks run without bypass.

`pwa-design.spec.ts` checks reload/rollback, native dialog cancellation/focus, full mixed-day timeline, keyboard/table parity and narrow labels. Follow the [manual](user-manual.md) scenarios and inspect screenshots after geometry checks. Physical iOS and AK-authorized Android emulator fallback evidence, including physical Android limitations and scale restoration, are recorded in the [comparison](../design-system/physical-pwa-comparison.md); home-screen installation and native adoption remain separate release checks.
