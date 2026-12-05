# Winter Glove Korean Landing (`#3331`) — Specification

Sources: [Intent](../intent/issue-3331.md) · [Landing spec](landing.md) · [Issue #3331](https://github.com/WizardFactory/TodayWeather/issues/3331).

## Scope & Retained Behavior

- **Retained unchanged**: Domain routing, zero runtime weather API calls, strict landing CSP, explicit worldwide GA4 opt-in consent (`tw_consent`), primary CTA (`https://link.todayweather.ai/open`), Seoul hourly forecast link (`https://link.todayweather.ai/place/seoul`), store campaign links (`pt=117919046&ct=landing`, Google Play `utm_campaign=landing`), desktop store QR, evergreen `og:*` metadata synced with `web/index.html`, and evergreen `landing/assets/ios-hourly.webp` retained on disk for seasonal reversion.
- **Excluded**: Merging PR, production S3/CloudFront uploads, non-Korean landing routes, and private GTM/ad-account references.

## Observable Requirements

1. **Hero Question & Comparison Copy (`AC1`)**:
   - `<h1>` in `landing/ko/index.html` reads `어제도 손이 시렸는데,<br>오늘은 장갑 챙길까?`.
   - Hero supporting paragraph reads `어제 같은 시각과 오늘 아침 기온을 나란히 보세요.`.
2. **Winter Native Hourly Chart (`AC1`)**:
   - `landing/assets/winter-hourly.webp` (`720 x 486` WebP, cropped from `docs/user/ios-app/screenshots/03-current-location.png` at `(0, 646)`) replaces `../assets/ios-hourly.webp` inside `<figure class="forecast">`.
   - Hero summary reading matches the exact capture: `서울 명동 · 예시 화면`, `-1.1°`, `맑음 · 체감 -4°`, `어제보다 +0.6°`, and accurate descriptive `alt` text noting 6시 (`-5°` vs `-4°`) and 9시 (`-4°` vs `-3°`) series and legend.
3. **Campaign UTM Allowlist (`AC2`)**:
   - `landing/assets/landing-analytics.js` extends `campaigns` to allow `utm_campaign: ['landing', 'winter_2026_12']` and `utm_content: ['gloves', 'daycare', 'snow']` alongside existing `utm_source` (`google`, `todayweather.ai`) and `utm_medium` (`cpc`, `web`).
   - Unknown or unlisted query keys/values (e.g., `gclid`, arbitrary `utm_content`, `private`) continue to be stripped from `page_location` and scrubbed before loading `gtag/js`.
4. **Typography, Responsive Layout & Accessibility (`AC3`)**:
   - `landing/assets/landing-sans.woff2` contains glyphs for every printable body character in `landing/ko/index.html` (`npm run test:landing` passes).
   - At `360×800`, `390×844`, `1280×800` (light & dark mode) and `200%` zoom, `scrollWidth <= clientWidth`, hero copy and CTA stay legible and unclipped, and both chart series (`당일 기온`, `전일 기온`), hour labels, and legend remain identifiable.
5. **Packaging Dry-Run & Reversion Documentation (`AC4`)**:
   - `node landing/src/analytics/render.mjs` produces a valid packaged HTML output with `LANDING_GA_ID` injected without modifying tracked files.
   - `landing/README.md` documents the winter capture provenance, seasonal reversion procedure (restoring evergreen copy, `ios-hourly.webp`, and re-running font subsetting), and deploy/rollback commands.

## Verification Strategy

- **Unit/Asset tests**: `npm run test:landing`, `node --test landing/tests/analytics.test.mjs`, `npx vitest run web/test/link-preview.test.ts`, `python3 scripts/check-artifact-policy.py --staged`.
- **Browser smoke (local HTTP + Ego Lite)**: Inspect rendered landing and packaged GA4 preview across 360 px, 390 px, 1280 px (light/dark) and 200% zoom, and verify campaign UTM retention vs stripping and consent opt-in.
