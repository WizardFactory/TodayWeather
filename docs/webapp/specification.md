# Webapp product specification

Originally proposed 2026-09-24; updated for the static-only implementation. This is a parity ledger, not a claim that every target is implemented. Authority and acceptance: [intent](intent.md). Architecture: [technical design](technical-design.md). Delivery: [implementation plan](implementation-plan.md).

## Product promise and audience

Users should be able to open a link on mobile or desktop and understand today's weather relative to yesterday, upcoming hourly/daily changes and air quality. Returning users can manage local preferences and cities. Installation and location permission are optional for browsing. Browser notifications are unavailable in the current static client; scheduled/condition-based alerts remain a future parity goal.

Primary journeys: checking before leaving home, comparing saved cities, inspecting a pollutant/station, reviewing national conditions/warnings, and, in future separately scoped work, receiving scheduled/condition-based city notifications. Preserve weather meaning and actions while adapting density and interaction to the browser.

Default product proposal: one TodayWeather web product with weather-first and air-first startup options. TodayAir's combined weather screen remains available. International weather is included where supported by data; national maps/warnings are explicitly Korean. The UI supports seven languages (AK, 2026-09-27; see the Locale row below and [supported languages](#supported-languages-and-screen-sizes)). Source definitions are in the [screen inventory](../rewrite/screen-specifications.md), not inferred from screenshots alone.

## Feature parity ledger

`Required` means required for a supported-browser parity release. `Adapted` preserves the outcome with web interaction. `Decision` is unresolved and must be accepted or implemented before claiming that area is equivalent. Internal delivery stages do not remove requirements. The current static release explicitly excludes implemented web alerts; it must not claim complete parity. See [implemented surface](implementation.md).

| Existing screen | Web target and behavior | Classification / release proof |
| --- | --- | --- |
| S01 Initial location | `/start`: search, recommended cities, user-triggered current location; no permission prompt on page load | Required: selected city loads; denied/timeout still permits search |
| S02 Favorites/search | `/locations`: add, select, delete, disable current location; current weather/air previews and notification entry | Required: stable city IDs survive reload/deletion and in-flight requests |
| S03 Hourly | `/weather/:locationId/hourly`: current hero, yesterday comparison, aligned temperature/rain/air series and expanded detail | Required: all supplied details, zero/missing values, midnight and scroll/touch/keyboard |
| S04 Daily | `/weather/:locationId/daily`: min/max, AM/PM conditions, precipitation, optional life/air detail | Required: day alignment, units and optional fields |
| S05 Air detail | `/air/:locationId?pollutant=...`: AQI/pollutants, grade/action text, station selection, hourly/daily outlook | Required: every supported pollutant/standard, missing station and source freshness |
| S06 Menu/settings | Persistent desktop navigation; mobile More drawer; feedback/about/version/external wind link | Adapted: existing eligible destinations and keyboard/back behavior |
| S07 Units | `/settings/units`: all six dimensions and the existing supported value sets | Required: request/display/cache units agree; any future alerts must use the same semantics |
| S08 Radio preferences | `/settings/:section`: units, startup page, 0/30/60/180/360/720-minute refresh choices, supported themes | Adapted: immediate preference save; refresh occurs while active/on return, not guaranteed in background |
| S09 Notifications | Current `/notifications/:locationId`: unavailable explanation, mobile-app guidance and a return-to-weather link, with no subscription or scheduling form | Future parity gap: requires separate service design and actual supported-device delivery, ownership, unsubscribe, timezones and duplicate handling |
| S10 Nationwide weather | `/nation/weather`: fixed KR map with temperature/weather, precipitation and wind modes; accessible list alongside | Required: all existing modes, missing city and unit handling |
| S11 Nationwide air | `/nation/air`: KR map/list, PM2.5/PM10/O3/NO2/SO2/CO selector | Required: field/grade mapping, real zero, partial regions |
| S12 Warnings | `/warnings`: announcement time, bulletin sections, image/text and explicit empty/error states | Required: safe text rendering, missing image and stale/offline distinction |
| S13 Web monetization | The WebApp remains free. The repository includes the optional, release-controlled [in-feed ads contract](../../specs/issue-3277.md) for weather, air and saved places. | The implementation ships ad-free until an ads release is authorized. Native receipts do not unlock any WebApp entitlement. |
| S14 Legacy guide | `/help`: browser location, notifications, installation, units and data freshness instructions | Adapted: replace obsolete native directions; the old guide is hidden in the legacy menu |
| S15 TodayAir weather | `/weather/:locationId/overview`: combined hourly/daily conditions, reachable from air mode | Required: retain combined information, no forced switch to a different product |
| S16 TodayAir primary air | Air-first home/startup option using S05 with TodayAir information priority | Required: restored startup preference and accessible weather switch |

All rows derive from [S01–S16 definitions](../rewrite/screen-specifications.md); routes above describe the parity targets. Current implementation consolidates settings at `/settings`; use [implementation status](implementation.md) for actual route/feature coverage.

| Cross-cutting/mobile integration | Web treatment | Parity boundary |
| --- | --- | --- |
| Share | Public region URL, native share sheet when available, copy-link fallback | Never expose private favorite IDs, full current coordinates or alarm data in a public link; confirm approximate region preview |
| Location permission/native settings | HTTPS browser geolocation after a click; retry and browser-settings help | No automatic OS settings launch or continuous background tracking |
| Native preferences/app group | Versioned origin-local favorites/settings; export/import of web favorites | Browser cannot read native app storage; mobile transfer needs an explicitly added mobile export or account-sync project |
| Home-screen install | Manifest/icons/service worker; contextual installation help | Install shortcut is not an OS weather widget |
| iOS/Android widgets and Watch | Keep existing native apps; explain native availability and offer the web dashboard | Native-only: not claimed as equivalent PWA widgets/Watch app |
| Daily/condition push | Current static client offers native-app guidance only | Future design must establish scheduling, ownership and device delivery; PWA installation alone does not enable alerts |
| Ads/IAP/restore | Independent web policy and optional hosted billing; explicit signed entitlement service | Native store purchases and AdMob are not directly reusable web integrations |
| Photo/light/dark/old themes | Maintain information/accessibility and recognizable palettes; curated licensed photo assets if enabled | Photo provider and asset rights are a launch dependency; do not silently substitute a broken background |
| Locale, feedback, reviews | Decision (AK, 2026-09-27): seven UI languages — Korean, English, Spanish, Japanese, German, Portuguese, French — from the browser language with a settings override ([supported languages](#supported-languages-and-screen-sizes)). Feedback link and optional store links | No native review prompt; the selected language is sent as `Accept-Language`, so server prose follows it where the backend supports that language (backend language support is a separate issue) |
| External maps/links | Open a clearly labeled external destination with safe navigation | External service availability is distinct from core weather availability |

The WebApp is free without account sign-in. The ad-free build remains the default; the [separately approved ads release](../../plans/issue-3277.md#owner-operations-ak) can enable AdSense without adding a paid entitlement. At release, the ledger must contain no unexplained omission: each Decision needs a resolved policy, owner and user-visible behavior.

## Information architecture and responsive layout

Mobile, approximately 320–767 CSS px: city header plus search/refresh, current condition and yesterday delta, then active chart/detail; bottom navigation is Hourly / Daily / Air / Locations / More (target; the current client uses an off-canvas menu and in-page tabs, see [implementation status](implementation.md#specification-items-not-implemented-or-adapted)). Air-first mode changes the initial view, retaining access to the combined weather overview. Share and notifications are city-scoped actions.

Tablet, approximately 768–1023 px: compact sidebar or rail and one main chart column. Desktop, 1024 px and wider: saved cities/navigation on the left, hero plus hourly/daily content in the main column, air/warnings/detail panel to the right. The air screen gives the pollutant chart the main column. Maps always have a text/list alternative. Breakpoints are design starting points, to validate at the [reference sizes](#supported-languages-and-screen-sizes) and 200% zoom.

Do not stretch a phone screenshot to desktop. Keep horizontal scrolling inside forecast strips, not the whole page. Show source/publication time close to data; never encode AQI state solely by color. Charts need labels, focusable interactions and a table alternative. Respect reduced motion, keyboard navigation, focus after dialog dismissal, safe areas and sufficient touch targets. Target WCAG 2.2 AA through implementation review/testing, not a compliance claim from this document.

## Supported languages and screen sizes

**Languages.** The UI supports seven languages (AK, 2026-09-27; this replaces the earlier Korean-only decision). The first supported browser language is used (region ignored, e.g. `pt-BR` → Portuguese); any other browser language, including Chinese, falls back to English (the same rule as the mobile apps, [#2613](https://github.com/WizardFactory/TodayWeather/issues/2613)). Settings can override the choice, which is stored with the preferences. The choice sets `<html lang>`, the document title, all built-in text, date/number/relative-day formatting and catalog city names, and is sent as `Accept-Language` on every API request; weather snapshots and cached queries are kept per language. Server-provided text (current-location names, summaries, wind directions, station names, warning bodies) is shown as the server returns it: it follows the selected language once the backend supports that language, which is handled in a separate issue. The web review covers the web app's own layout and built-in text. Translations use natural everyday wording; abbreviations are limited to the language's standard short forms (weekday abbreviations, unit symbols, established acronyms), and a slot that cannot fit the natural wording changes its layout instead (ellipsis only for place names).

**Display defaults by country** ([#2613](https://github.com/WizardFactory/TodayWeather/issues/2613), owner 2026-09-27). The country is the region of the device language: the first browser language's region, or that of a later tag in the same language (e.g. `["ko", "ko-KR"]`); a region from another language (the `en-US` in `["de", "en-US"]`) is ignored, and without a region the international standard applies. Managed countries are KR, JP, US, DE, GB, CA, AU, FR, BR, ES, MX (Tier 1) and CH, AT, BE, IE, NZ, PT, AR, CL, CO, UY (Tier 2).

| Countries | Temp | Wind | Pressure | Distance | Precip | AQI standard |
| --- | --- | --- | --- | --- | --- | --- |
| KR | C | m/s | hPa | km | mm | `airkorea` |
| JP | C | m/s | hPa | km | mm | `airnow` |
| US | F | mph | inHg | mi | in | `airnow` |
| GB | C | mph | hPa | mi | mm | `airnow` |
| CA, AU, NZ, IE, DE, AT, CH, FR, BE, BR, PT, ES, MX, AR, CL, CO, UY | C | km/h | hPa | km | mm | `airnow` |
| International standard (any other or unknown country) | C | m/s | hPa | km | mm | `airnow` |

Units saved before this change stay as they are. Each unit the user picks in Settings is recorded as the user's choice and never replaced; the others follow the country's defaults. Hours, dates and decimals follow the locale data of a managed country whose browser language is a supported UI language (for example 12-hour clock and month/day for `en-US`, decimal comma for `pt-BR`/`es-ES`, decimal point for `es-MX`), keeping them when the UI language changes (an `en-US` device in French shows `9/23 · 12:00 PM` and `5.4 mph`), with only weekday and AM/PM words in the UI language; anything else uses the international standard: 24-hour clock, month-day (`MM-DD`) and a decimal point.

| Language | Code | Register | Status |
| --- | --- | --- | --- |
| Korean | `ko` | polite (해요체) | Source catalog |
| English | `en` | plain US English | Translated; native review pending |
| Spanish | `es` | neutral international, `tú` | Translated; native review pending |
| Japanese | `ja` | polite (です/ます) | Translated; native review pending |
| German | `de` | formal `Sie` | Translated; native review pending |
| Portuguese | `pt` | Brazilian, `você` | Translated; native review pending |
| French | `fr` | formal `vous` | Translated; native review pending |

Server language support observed on 2026-09-27 (read-only, backend unchanged): the server's prose catalogs cover `ko`, `en`, `ja`, `de` (plus `zh-CN`, `zh-TW`); other languages fall back to English there.

**Screen sizes.** Supported CSS widths are 320 px and up: phones 320–440 px, tablets about 750–1340 px, desktops up to 3440 px (content keeps its maximum width). Touch screens need at least 16 px form text (iOS zooms into smaller fields) and 44 px icon targets. The reference set for layout reviews is the top 10 South Korean CSS sizes per class (StatCounter, June–August 2026; phones from [#2605 (comment)](https://github.com/WizardFactory/TodayWeather/issues/2605#issuecomment-5850835358)); refresh it when device shares change:

| Class | Reference sizes (CSS px) |
| --- | --- |
| iPhone | 402×874, 393×852, 390×844, 440×956, 375×812, 430×932, 375×667, 414×896, 428×926, 420×912 |
| Android phone | 384×832, 360×780, 412×892, 412×915, 360×800, 320×694, 360×880, 412×883, 384×854, 412×869 |
| Tablet | 820×1180, 1205×753, 1280×800, 1334×800, 1180×688, 1180×629, 800×1280, 753×1205, 768×1024, 810×1080 |
| Desktop screen | 1920×1080, 2560×1440, 1536×864, 1024×768, 3440×1440, 1440×900, 1280×720, 2048×1152, 800×600, 1707×1067 (viewport about 135 px shorter for browser and taskbar) |

Phone and tablet sizes are checked in Chrome and Safari, desktop sizes in Chrome, Safari and Edge, each in every UI language ([test guide](testing.md#3-layout-check), `npm run test:layout`). Results are in the [coverage traceability](implementation.md#coverage-traceability).

## Primary flows

1. **First visit:** landing/last valid deep link → choose recommended city, search or current location → confirm region → fetch data → weather or air-first page. Location denied/timeout leaves the search form usable. A failed weather lookup offers retry and does not erase previously saved places.
2. **Daily use:** restore selected city/preferences → render last stored snapshot with its actual timestamp → refresh according to freshness → update each data section with its own provenance. A city switch or unit change invalidates ownership of a pending result; it cannot overwrite another city's screen.
3. **Search:** debounced input → predictions with region/country context → resolve coordinates → load weather → add favorite. Current bundled KR towns can support a limited fallback; global autocomplete needs the chosen provider. Clear no-results, provider-error and quota-limited messages remain distinct.
4. **Notifications:** choose city → explain that browser alerts are unavailable → recommend using the existing mobile app and offer a return-to-weather link. Do not request permission, collect a subscription or display a scheduling form. Future alert journeys require separate design and acceptance.
5. **Share:** preview a public region label → share/copy canonical region link → recipient resolves the region without the sender's favorites. Precise current location is not the default share payload.
6. **Offline:** load a previously visited shell and snapshot → persistent offline notice and observed/fetched time → cached forecast remains inspectable; no fresh-data claim. First-ever offline visit explains unavailable data. Notification scheduling remains unavailable online and offline.
7. **Update:** new app version detected → offer a user-initiated reload → activate compatible app/cache schema. Do not interrupt ongoing interaction on the first worker claim or imply that refreshing the app refreshed provider observations.

## State and data presentation rules

| State | User-visible behavior |
| --- | --- |
| Uninitialized/empty | Search/recommended cities, not an unexplained blank chart |
| Locating/loading | In-progress feedback and manual selection; retain useful prior data |
| Loaded | Values and matching units, observation/publication timestamps and attribution |
| Partially available | Render valid weather even when air is missing; unavailable section labeled explicitly |
| Stale | Show last available value with its own age and refresh action; missing new air cannot appear freshly updated |
| Offline | Cached snapshot clearly identified; warnings explicitly cannot confirm current safety |
| Permission denied | Functional manual search and contextual permission help; no repeated prompts |
| Rate limited/server error | Bounded retry, retry-after where supplied, clear retry action; no request storm |
| Storage unavailable | Session-only experience with notice; corruption/quota errors do not prevent weather access |

True zero, unavailable/sentinel, empty collection and unsupported product are different states. Yesterday and local midnight use the selected location's time context. Preserve precipitation durations and AQI grade standard; show the source's units and avoid converting a value twice.

## Product acceptance for implementation

- Every required/adapted ledger row has browser evidence against fixtures and, where relevant, staging integrations. Commercial and native-only exceptions have explicit product disposition.
- Supported-browser baseline: release-time current and previous major Safari/iOS Safari, Chrome/Android Chrome, Edge and Firefox for weather browsing; install behavior is separately tested; future push support requires its own device matrix. Pin exact versions in release evidence, not this timeless requirement.
- All weather/air/map/unit/date/race/error cases in the [existing verification matrix](../rewrite/verification-matrix.md) that apply to the web must be mapped to tests before release. The current mapping, including uncovered and manual items, is the [coverage traceability](implementation.md#coverage-traceability); not every case is covered yet. Existing snapshots are characterization inputs, not proof that old bugs should be preserved.
- Performance targets, proposed: cached city content visible within 1 second; p75 initial LCP ≤2.5 seconds on an agreed mobile profile; API success ≥99% excluding rejected user input, with product freshness tracked separately. Establish load/traffic and sample definitions in the spike before treating these as release SLAs.
- Fresh-data success, failed searches, source age, API latency/errors, location permission outcomes are measured separately, without precise coordinates or subscription keys in analytics. No measurement is implemented yet ([release gaps](implementation.md#release-gaps)).

## Scope decisions

AK has confirmed the parity priority, static-only operation, a seven-language UI and the `app.todayweather.ai` domain. React/Vite and direct API reads are implemented. Issue #2646 prepares reuse of existing static hosting; production execution, monetization and schedule remain decisions. Recommended defaults and tradeoffs are in the [technical design](technical-design.md). Paid entitlement, login/sync and separate TodayAir branding remain decisions, not hidden requirements. The [implementation plan](implementation-plan.md) sequences them without blocking independent browser/domain work.


## Design-system adoption (#2649)

The normative [shared design system](../../specs/design-system.md) and [production adoption contract](../../specs/pwa-design-adoption.md) supersede the older daily-list and fixed-size theme presentation. Layout breakpoints are 768/1024/1440/1600px; input device tiers independently select mobile/tablet/desktop type roles. The weather reading order is hero, hourly chart, Cordova-style daily chart, air, details. The daily chart includes past dates, AM/PM weather, precipitation and min-max bars on a shared cool-to-warm vertical scale, with today's current marker. Its table preserves the same values. The hourly chart includes all supplied hours, today/yesterday value dots, an in-range current observation, precipitation and a persisted wind/humidity expander. Keyboard arrows/Home/End announce the selected data.

Settings offers system/light/dark appearance, sky/plain/classic current-weather background, 90/100/115/130% text size and opt-in sky motion. Motion stops under reduced-motion preferences. Display choices survive reloads independently of units and favorites, and legacy themes remain valid on rollback. Data replacement/deletion requires a cancellable native confirmation with focus restoration. See the maintained [user manual](user-manual.md).
