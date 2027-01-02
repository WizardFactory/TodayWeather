# Specification: Country-based menus, 4th page, and regional forecast surfacing (#2613)

Behaviour and design contract for country-based shell navigation, the 4th page (`Air`), side menus, official warning surfaces, and Hourly/Daily forecast surfacing across WebApp (`web/`, PWA and desktop), native iOS (`ios/`), and native Android (`android/`).

- **Requirements & Intent:** [#2613](https://github.com/WizardFactory/TodayWeather/issues/2613) · [intent](../intent/issue-2613-regional-ux.md)
- **Implementation Plan:** [plan](../plans/issue-2613-regional-ux.md)
- **Architecture Diagram:** [regional-ux-2613](../docs/architecture/diagrams/regional-ux-2613.html) ([source](../docs/architecture/diagrams/regional-ux-2613.json))
- **Written against `origin/master` commit:** `74b7ae4191d92a10f5d6c1c3b374a37818342d3f` (2026-12-04)

Every numbered case ID (`RG-*`, `TB-*`, `MN-*`, `FC-*`, `PL-*`, `SC-*`) must be covered by unit/domain tests or platform UI/E2E verification suites naming the case ID.

---

## 1. Retained Behavior, Changes, and Exclusions

| Area | Current (`74b7ae419`) | With this change |
| --- | --- | --- |
| Device region resolution | `web/src/locale.ts` (`detectRegion`) returns `null` when missing, else returns the extracted 2-letter code even for unmanaged countries (e.g. `"SG"`), leaving `defaultUnits`/`configureFormats` to check `MANAGED_REGIONS`. `android/.../AppLanguage.kt:region` returns the last `-` segment of the first tag containing `-` else `"KR"`. `ios/.../AppLanguage.swift:region` returns the last `-` segment else `"KR"`, and `AppLaunch.swift:441` (`ShellLocale`) passes `AppLanguage.webLanguages(preferredLanguages)` (which strips/rewrites tags like `de-AT → de-DE`, `ja-JP → ja`, `en-KR → en-US`). | All three surfaces share one pure `detectRegion(tags)` algorithm: returns one of the 21 `MANAGED_REGIONS` or `null` (international default), **never `"KR"`** on missing/unmanaged tags and **never scanning past a first unmanaged region tag**. iOS resolves `deviceRegion` directly from raw `preferredLanguages` before WKWebView tag minimization (`Locale.current.region` stays reserved for `Ads/Monetization.swift`). |
| 4th page (`Air`) | Native iOS (`ShellTab`) and Android (`Tab`) always render 4 tabs (`Locations, Hourly, Daily, Air`); WebApp always renders `Air` in the sidebar and `view-tabs`. | Retained **only when `deviceRegion == "KR"`**. All 20 non-KR managed countries and `null` show 3 tabs (`Locations, Hourly, Daily` on native; `hourly \| daily \| overview` on WebApp) and open an in-place Air Detail Sheet on tap from inline air indicators. |
| Side menu & wind map | Native hides `specialWeather, nationalWeather, nationalAir, nullschoolWind` outside `KR`; WebApp shows all KR nationwide/warning menus regardless of country and links to `https://earth.nullschool.net/` (Web) or Korea-centered URL (native). | `specialWeather, nationalWeather, nationalAir` (and WebApp `/nation/*`, KR `/warnings` nav items) stay `KR`-only. `nullschoolWind` becomes universal and opens centered on the viewed location. Unintegrated regional menus are omitted (`Silent Omission`); `officialWarningsLink (↗)` appears in non-KR side menus for any overseas country in §4.2, and in the forecast footer on all devices (including `KR`) whenever the viewed country is non-KR in §4.2 and **no active in-app warning banner** is currently displayed. |
| Official warnings | Server1 serves KMA for `KR` and `/warnings` for `FR` (#3083) and `ES` (#3107); only `CoordinateWarnings` clients exist without forecast top-banner UI. | Active warnings for the **viewed location** render as a top contextual banner on Hourly/Daily screens (when `CoordinateWarnings` returns `state: "current"` active rows or KR KMA special warnings apply), opening a detail sheet with official `sourceUrl`. |
| Hourly & Daily surfacing | Overseas `hourlyDetails` (#3077), `CoordinateAirForecast` (#3082), `CoordinatePollenForecast` (#3082 / #3305) are decoded by clients without regional emphasis or inline metric switching. | 3-tier dynamic layout driven by **viewed location** country allow-list/priority profile + objective canonical SI thresholds (Tier 1 contextual top strip max 2 items, Tier 2 inline hourly metric pills, Tier 3 daily range bar + precip mm + conditional badges). |
| Pollen UI | WebApp/native only render legacy KMA `pollenOak/Pine/Weeds` on `0..3` scale. | Preserve KMA `0..3` domestic pollen unconditionally when present; conditionally render coordinate pollen by `payload.source` (`cams_europe` `dateLocal`/`grains/m³`/`daily-max` CC BY 4.0 vs `google` `dateUtc`/`0..5`), omitting coordinate pollen UI when absent, expired (`>= 24h`), or server flags are off. |

**Explicitly retained:** iOS's floating rounded bottom menu geometry and Android's full-width tab bar (`#3392`, which supersedes the floating menu on Android), fixed banner strip above the menu, non-interactive gap, keyboard/foldable safe-area rules ([specs/issue-3246.md](issue-3246.md), `#3280`); WebApp clean-address HMAC policy and AdSense in-feed slot rules ([specs/issue-3277.md](issue-3277.md)); KMA domestic middleware/storage (`DB_DATA_VERSION`); all existing unit choices saved by users.

**Explicitly excluded:** the general translation catalog expansion and Chinese removal (`#2612` / `flimsy-elk`), legacy Cordova (`client/`), non-European civil-day pollen acquisition (`#3304`), new backend feed acquisitions beyond `#3077`/`#3082`/`#3083`/`#3107`/`#3305`, production feature-flag enablement on `tw-svc`, and store territory expansion / localized App Store screenshots.

---

## 2. Device Region Resolution (`RG-1`..`RG-6`)

### 2.1 Canonical Managed Countries

`MANAGED_REGIONS` matches `web/src/locale.ts` verbatim (21 ISO 3166-1 alpha-2 codes):
- **Tier 1 (11):** `KR`, `JP`, `US`, `DE`, `GB`, `CA`, `AU`, `FR`, `BR`, `ES`, `MX`
- **Tier 2 (10):** `CH`, `AT`, `BE`, `IE`, `NZ`, `PT`, `AR`, `CL`, `CO`, `UY`

### 2.2 Resolution Algorithm

Given ordered device language tags `tags` (`navigator.languages` on Web, `Locale.preferredLanguages` on iOS, `LocaleList.getDefault()` on Android):
1. Return `null` if `tags` is empty.
2. Let `primary` be the lowercase language subtag of `tags[0]` (before first `-` or `_`).
3. Scan `tags` in order: find the **first** tag whose lowercase language subtag equals `primary` and contains a 2-letter ASCII region subtag (`^[A-Za-z]{2}$`, ignoring 4-letter script subtags such as `Hans`/`Hant` and 3-digit numeric UN M49 regions). Normalize that extracted region subtag to uppercase.
4. First matching region wins: if step 3 finds an extracted region code, return that code **if and only if** it belongs to `MANAGED_REGIONS`; otherwise return `null` (international default). Do **not** keep scanning past an unmanaged region (for example `["en-SG", "en-GB"]` resolves to `null`, not `"GB"`), and never fall back to `"KR"` when no region subtag exists.
5. **Platform-specific iOS ordering constraint (`ios/TodayWeather/Shell/AppLaunch.swift`):** `ShellLocale` MUST compute `deviceRegion` directly from raw `preferredLanguages` using `detectRegion(preferredLanguages)` (with **no** fallback to `Locale.current.region`, so `RG-2` and `RG-6` agree 100% across Web, iOS, and Android), **before** `AppLanguage.webLanguage(preferredLanguages)` rewrites tags for WKWebView compatibility (`de-AT → de-DE`, `ja-JP → ja`, `en-KR → en-US`). Keep `Locale.current.region` exclusively in `ios/TodayWeather/Ads/Monetization.swift` (`CrashReportingSourceTests.swift`), and retain `webLanguage` and `acceptLanguage` separately only for catalog / HTTP `Accept-Language`.
6. Introduce `detectRegion` (`String?`), iOS `ShellLocale.deviceRegion: String?`, and Android `AppLocale.deviceRegion(): String?` additively in `PR-1` alongside existing non-null compatibility wrappers (`AppLanguage.region`, `ShellLocale.region`, `AppLocale.region()`) so all unmodified native callers (`MainActivity`, `NationScreens`, `NationSource`, `ShellModel`, `ShellTests`, `SettingsHandoffTest`) still compile and pass tests on `PR-1` standalone; migrate those callers to nullable `deviceRegion` (`String?`) and retire the legacy fallback assertions in `PR-3` (Android) and `PR-4` (iOS). Verify `Units.defaults(region:)` and analytics defaults accept `String?` (`null` → international default, `KR` → `KR`). Harmonizing the legacy 21-country native `UnitSettings.defaults` table (`AppState.swift`/`AppState.kt` e.g. `DE` `mb` vs `web/src/locale.ts` `hPa`) stays scoped to the `#2613` language/unit-defaults slice (`flimsy-elk`), not `RX-1`.

| ID | Input `tags` | Expected `deviceRegion` | Notes |
| --- | --- | --- | --- |
| `RG-1` | `["ko-KR", "en-US"]` | `"KR"` | Managed Korea shell applies |
| `RG-2` | `["ko"]`, `["en"]`, `["ja"]`, `[]` | `null` | Missing region uses international default, never `"KR"` (even if iOS system region differs) |
| `RG-3` | `["de", "en-US"]` | `null` | Secondary tag with different primary language is ignored |
| `RG-4` | `["fr-CA", "en-US"]` | `"CA"` | Non-KR managed Tier 1 country |
| `RG-5` | `["de-AT"]`, `["de", "de-AT"]` on iOS/Android/Web | `"AT"` | Must not be overwritten to `"DE"` by `AppLanguage.webLanguage` (`AT` avoids `DE` `mb` default) |
| `RG-6` | `["zh-Hant-TW"]`, `["vi-VN"]`, `["en-SG"]`, `["en-SG", "en-GB"]` | `null` | Unmanaged countries fall back to international default; first matching region wins |

---

## 3. 4th Page (`Air`), Bottom Tabs, Startup Fallback, and WebApp Parity (`TB-1`..`TB-8`)

### 3.1 Tab Bar / Navigation Availability by `deviceRegion`

- **Native iOS (`ShellTab`, `TabMenu` in `BottomAreaView.swift`) and Native Android (`Tab`, `TabMenu` in `Shell.kt`):**
  - `deviceRegion == "KR"`: 4 tabs in order `[LOCATIONS, HOURLY, DAILY, AIR]` (`search, forecast, dailyforecast, air`).
  - `deviceRegion != "KR"` (20 non-KR countries + `null`): 3 tabs in order `[LOCATIONS, HOURLY, DAILY]`.
  - Floating menu layout invariants (`#3246`, `#3280`): retain pill shape (`28` dp/pt menu radius, `24` dp/pt selected pill), minimum `48x48` target size, label wrapping, fixed/floating banner strip directly above the menu, non-interactive gap, and high-contrast/VoiceOver/TalkBack selected semantics (`3` tabs split the menu width evenly up to `600` dp/pt max width).
  - **Android: superseded by `#3392`** (AK, 2026-12-09): a full-width opaque tab bar with no pill, radius or `600` dp cap; the tabs split the window's inner width evenly, the selected tab shows a filled icon and a semibold label, and the banner strip lies at the window's inner width above the bar ([spec](issue-3246.md#bottom-area) BA-1, BA-2, BA-8). The `48x48` dp targets, label wrapping, the gap and the selected semantics stay. The pill, radius and `600` pt cap above remain iOS's.
- **WebApp (`web/src/App.tsx`, `web/src/Weather.tsx`, `web/src/addresses.ts`, `web/src/ads/eligibility.ts`):**
  - `deviceRegion == "KR"`: sidebar displays `nav.weather`, `nav.air`, `nav.locations`, `nav.nationWeather`, `nav.nationAir`, `nav.warnings`, plus universal `nav.windMap (↗)`; weather `view-tabs` displays `["hourly", "daily", "air", "overview"]` (`overview` hidden on shared link preview as today).
  - `deviceRegion != "KR"`: sidebar displays `nav.weather`, `nav.locations`, `nav.officialWarnings (↗)` (when viewed city country has a verified portal), `nav.windMap (↗)`; omits `nav.air`, `nav.nationWeather`, `nav.nationAir`, and KR `nav.warnings`. Weather `view-tabs` displays `["hourly", "daily", "overview"]` (`overview` omits the 4th-page `airPath` jump button).

### 3.2 Startup Page and Non-KR Air Access

- **Non-destructive fallback:** If persisted `settingsInfo.startupPage == "3"` (native) or `settings.startup === "air"` (WebApp) on a device where `deviceRegion != "KR"`:
  - Stored preference is **preserved** on disk (not silently overwritten).
  - Read-time routing (`StartupPage.tab`, `PlaceRows.startTab`, Web `routeFor`/`weatherRoute`) resolves to `HOURLY` (`"hourly"`).
- **Settings list:** When `deviceRegion != "KR"`, Settings → Startup Page list (`SettingLists` on native; `<select>` in `web/src/App.tsx:SettingsPage`) omits the `"3"` / `"air"` (`LOC_AIR_INFORMATION`) option.
- **Direct routes, shared links, and deep links on non-KR (`#3277` `AD-3`, `AD-9`, `EL-4`, `EL-6`, `RQ-8`):**
  - WebApp `/air/:segment`: navigating to `/air/:segment` (with optional `pollutant` and/or `from=link`) when `deviceRegion != "KR"` redirects through the single `AD-9` navigation helper (`replace: true`) to `/weather/:segment/hourly`, stripping `pollutant` from the URL, **preserving `from=link`** when present (e.g., `/air/tokyo?from=link&pollutant=o3` → `/weather/tokyo/hourly?from=link`), and optionally carrying valid `pollutant` in non-URL navigation state to open the in-place Air Detail Sheet (`AD-9` rules apply cleanly: link-arrival `from=link` stays a non-ad document at both source and destination under `EL-4`, loading zero `adsbygoogle.js` scripts and calling `adsbygoogle.push` zero times).
  - WebApp `/loc?lat=...&lon=...&view=air` and `/place/:publicId?view=air`: on `deviceRegion != "KR"`, resolve `view` directly to `"hourly"` before building the destination route (never routing to `/air/:segment`), preserving `from=link` intact (`AD-3`, `EL-4`). An explicit Air request opens the in-place detail once there is usable weather, including when readings are missing. Visiting `/nation/*` or KR `/warnings` directly on non-KR remains non-monetized (`EL-6`).
  - Native deep links (`specs/deeplink.md`): if an external deep link opens `WeatherView.AIR` on a non-KR device, route to `HOURLY` and apply the explicit request to the **In-Place Air Detail Sheet** (`TB-7`). A Korean-region device uses the existing Air tab for the same request, including for an overseas city. Android Air-widget actions use this same destination rule, keyed to the widget’s saved place.
  - A supported explicit request retains its requested pollutant. Available readings appear promptly. While matching Weather or Air work can still supply the reading, keep the weather loading or saved preview treatment, or show a named loading message in an open Air destination. After settlement explain unavailable readings in the requested metric, even when the whole feed is absent. Keep other supported readings. Ordinary browsing omits an empty Air section.
  - The existing weather error and retry remain in charge without usable weather. An accepted retry continues the same request. Dismissing the retry abandons unopened automatic entry. An already open destination with usable weather settles in place from matching evidence. Closing, leaving the Air destination or receiving a replacement link ends automatic entry. The same-place Web redirect and Android configuration recreation preserve the active request. Web history or an internal reload does not replay it.
  - A supported Air notification or current-position widget can wait through the matching location lookup. Keep the existing confirmation above the active detail and let it receive the user's action. Canceling before a sheet is offered leaves it closed. An already displayed Air tab or sheet keeps its metric when the same place remains selected. A changed location ends the old request.
  - A current AQI grade with a readable label from its active standard can answer an explicit AQI request without a numeric index. A regional observation can answer its matching pollutant through three hours from its original observation time.
- **In-Place Air Detail Sheet (non-KR replacement for 4th tab):**
  - Tapping the inline air quality orb/chip/card on `HOURLY`, `DAILY`, or `overview` opens the `Air` tab when `deviceRegion == "KR"`, and opens a modal/drawer **Air Detail Sheet** in place when `deviceRegion != "KR"` (showing current `AirStation` readings, `observedAt`, station name, `airSummary`, and hourly `CoordinateAirForecast` rows + `attribution`).

| ID | Condition / Action | Expected Result |
| --- | --- | --- |
| `TB-1` | `deviceRegion == "KR"` on Web, iOS, Android | 4 tabs (`Locations, Hourly, Daily, Air`); Web `view-tabs` has `hourly, daily, air, overview`; Settings Startup Page offers `Air` |
| `TB-2` | `deviceRegion == "US"` (or `"JP"`, `"DE"`, `null`) on Web, iOS, Android | 3 native tabs (`Locations, Hourly, Daily`): floating on iOS, in the full-width tab bar on Android (`#3392`); Web `view-tabs` omits `air` (`hourly, daily, overview`); Settings Startup Page omits `Air` |
| `TB-3` | Non-KR device with persisted `startupPage = "3"` (`"air"`) | App launches onto `Hourly`; stored preference remains `"3"`/`"air"` unless user edits it in Settings |
| `TB-4` | Non-KR WebApp opens `/air/tokyo`, `/air/tokyo?from=link&pollutant=o3`, `/loc?lat=35.68&lon=139.69&view=air&from=link`, or `/air/s_<key>` | `/air/*` redirects (`replace: true`) to `/weather/<segment>/hourly` preserving `from=link` when present; `/loc?...&view=air` and `/place/*?view=air` resolve to `hourly` preserving `from=link`. For `from=link` arrivals, both source and destination documents load zero `adsbygoogle.js` scripts and issue zero `adsbygoogle.push` calls (`EL-4`); clean non-link `/air/*` redirects render zero `air` `AdSlot` mounts |
| `TB-5` | Non-KR native floating 3-tab menu with `#3246` anchored banner and `#3280` foldable safe-area / large font / TalkBack / VoiceOver (Android: the full-width tab bar of `#3392`, which supersedes the floating menu there) | 3 tabs distribute evenly (`<= 600` pt on iOS; the window's inner width on Android since `#3392`), bottom `TabMenu` targets `>= 48x48` dp (Android) / `>= 48x48` pt (iOS), selected indicator & accessibility traits intact, banner strip & gap unchanged |
| `TB-6` | `KR` device viewing overseas city (`Tokyo`, `New York`, `Paris`) | `Air` 4th tab remains visible and displays overseas air observation/forecast or explicit unavailable state (`airSummary` / `CoordinateAirForecast`) |
| `TB-7` | Open a supported explicit Air link (including an Android Air-widget action), or tap a populated Air summary on Hourly or Daily | An explicit link retains its pollutant, shows a named loading or unavailable result when needed, and uses the existing Air tab in KR or the in-place detail elsewhere. An ordinary summary opens its available detail. Closing the sheet restores the invoking forecast and focus. Leaving the Air tab ends automatic entry. |
| `TB-8` | WebApp `overview` on non-KR (`view-tabs`) | `overview` renders without the `airPath` 4th-page link button; tapping air summary panel opens the in-place Air Detail Sheet |

---

## 4. Side Menu, Top Contextual Warning Banner, and External Links (`MN-1`..`MN-8`)

### 4.1 Side Menu Row Visibility and Target Resolution

| Menu Item | Visibility Rule | Target / Behavior |
| --- | --- | --- |
| `specialWeather` (`기상특보`), `nationalWeather` (`전국날씨`), `nationalAir` (`전국미세먼지`) | `deviceRegion == "KR"` side menu only | Existing KMA/national views (unchanged). |
| `nullschoolWind` (`바람 지도 ↗`) | **All regions** (universal; `krOnly = false`) | Opens system browser (`↗`) at `https://earth.nullschool.net/#current/wind/surface/level/orthographic={lon},{lat},3000` where `{lon},{lat}` format the viewed place's coordinates rounded to 2 decimal places (`toFixed(2)` / half-away-from-zero rounding, preserving minus signs, e.g. `-70.67,-33.45`); falls back to `https://earth.nullschool.net/` if no place is selected. |
| `officialWarningsLink` (`현지 공식 기상특보 ↗`) | Shown in the **side menu** when `deviceRegion != "KR"`, AND shown in the **forecast footer / warning link row** on **all devices (including `deviceRegion == "KR"`)** whenever `viewedLocation.country != "KR"`, exists in §4.2, and **no active in-app warning banner** is displayed for that location (covering unintegrated countries like `JP`/`US`, disabled/unavailable feeds, AND calm wired responses such as `Madrid` `state: "current"` with `warnings: []`). Silently omitted when an active warning banner IS displayed (the banner + Warning Detail Sheet own the official `sourceUrl ↗`) or when the viewed country is unmapped. | Opens the viewed city's national agency warning portal in system browser (`↗`). Always uses `viewedLocation.country` (`MN-4`), never `deviceRegion`. |
| Unintegrated regional menus *(radar tiles, DWD subregions, AQHI maps, fire danger, estuary tide tables, etc.)* | **Omitted (`Silent Omission`)** | Do not display disabled, empty, or "coming soon" menu items until verified feeds exist on server1. |

### 4.2 Verified Official Warning Portal Table (External Link Fallback & Banner Citation)

Authorities match [official-warnings.md](../docs/reference/regional-weather/official-warnings.md). The initial consumer portal probe used HTTPS GET on 2026-12-04. The AR and CO rows include the [browser follow-up](../plans/issue-2613-regional-ux.md#ar-and-co-portal-follow-up-2026-12-04).

| Country | Authority | Official Warning Portal URL (opened externally `↗`) | Probe Status (2026-12-04) | In-App Banner Feed (`74b7ae419`) |
| --- | --- | --- | --- | --- |
| `KR` | KMA | `https://www.weather.go.kr/w/weather/warning.do` | HTTP 200 | **Wired** (`KMA special`) |
| `JP` | JMA | `https://www.jma.go.jp/bosai/warning/` | HTTP 200 | Pending server1 integration |
| `US` | NWS | `https://www.weather.gov/alerts` | HTTP 200 | Pending server1 integration |
| `DE` | DWD / MeteoAlarm | `https://www.wettergefahren.de/` | HTTP 200 | Pending server1 integration |
| `GB` | Met Office | `https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings` | HTTP 200 (canonical redirect) | Pending server1 integration |
| `CA` | ECCC | `https://weather.gc.ca/?layers=alert` | HTTP 200 (alerts map & table) | Pending server1 integration |
| `AU` | BoM | `https://www.bom.gov.au/weather-and-climate/warnings-and-alerts` | HTTP 200 | Pending server1 integration |
| `FR` | Météo-France | `https://vigilance.meteofrance.fr/fr` | HTTP 200 (matches `official-warnings.md`) | **Wired** (`#3083`, gated by server flag) |
| `BR` | INMET | `https://avisos.inmet.gov.br/` | HTTP 200 (warnings portal) | Pending server1 integration |
| `ES` | AEMET | `https://www.aemet.es/en/eltiempo/prediccion/avisos` | HTTP 200 | **Wired** (`#3107`, gated by server flag) |
| `MX` | SMN / CONAGUA | `https://smn.conagua.gob.mx/es/` | HTTP 200 (SMN portal with live alerts menu) | Pending server1 integration |
| `CH` | MeteoSwiss | `https://www.meteoswiss.admin.ch/services-and-publications/applications/hazards.html` | HTTP 200 (hazards portal) | Pending server1 integration |
| `AT` | GeoSphere Austria | `https://warnungen.zamg.at/` | HTTP 200 (redirects to `/wsapp/`) | Pending server1 integration |
| `BE` | KMI / IRM | `https://www.meteo.be/en/belgium` | HTTP 200 (national weather & warnings entry) | Pending server1 integration |
| `IE` | Met Éireann | `https://www.met.ie/warnings/today` | HTTP 200 | Pending server1 integration |
| `NZ` | MetService | `https://www.metservice.com/warnings/home` | HTTP 200 | Pending server1 integration |
| `PT` | IPMA | `https://www.ipma.pt/en/otempo/prev-sam/` | HTTP 200 (matches `official-warnings.md`) | Pending server1 integration |
| `AR` | SMN Argentina | `https://www.smn.gob.ar/alertas` | Headed Chromium received HTTP 403 from the datacenter. WMO and Argentine government sources still publish this target. | Pending server1 integration |
| `CL` | DMC / MeteoChile | `https://www.meteochile.gob.cl/PortalDMC-web/index.xhtml` | HTTP 200 | Pending server1 integration |
| `CO` | IDEAM | `https://www.ideam.gov.co/pronosticos-y-alertas` | IDEAM publishes the page and its alert links. Headed Chromium timed out from the datacenter. | Pending server1 integration |
| `UY` | INUMET | `https://www.inumet.gub.uy/alerta` | HTTP 200 (canonical INUMET alerts page) | Pending server1 integration |

When an authority publishes a replacement portal, update this table and the shared RX-1 policy and fixture together. Record publication and browser reachability separately. Update [official-warnings.md](../docs/reference/regional-weather/official-warnings.md) if its documented authority or source changes.

### 4.3 Top Contextual Official Warning Banner

On Hourly and Daily screens across all 3 platforms, evaluate warnings for the **viewed location** (strictly separated from `deviceRegion`):
1. **Overseas / `CoordinateWarnings` path (`packages/weather-core/src/warnings.ts:warningsAt`, `TWData/CoordinateWarnings.swift`, `core-data/CoordinateWarnings.kt`):**
   - Fetch `/weather/v000903/coord/{lat},{lon}/warnings` independently of weather snapshots using exact coordinates (`place.warningLocation ?? place`) and UI language. Discard late responses if the viewed place changed before completion.
   - Define `effectiveEnd(row) = row.endsAt != null ? min(row.expiresAt, row.endsAt) : row.expiresAt` so rows without `endsAt` use `expiresAt` (matching `warningsAt` where `Date.parse(effectiveAt) <= now && Date.parse(expiresAt) > now && (endsAt === undefined || Date.parse(endsAt) > now)`).
   - Re-evaluate `warningsAt(response, now)` / `current(now)` at render, on foreground resume / route return, **and via a local deadline timer scheduled for the earliest upcoming expiry boundary (`min(freshUntil, effectiveEnd(row))`) while Hourly, Daily, or an open Warning Detail Sheet remains active in the foreground**, so expiring banners, open detail sheets, and Daily warning dots clear immediately without user input or network refetch.
   - Render the **Top Contextual Warning Banner** if and only if at least one active warning survives (`issuer` in `sources` with `state == "current"` and `now < freshUntil`, and `effectiveAt <= now < effectiveEnd(row)`).
2. **KR KMA path:** Existing `current.special` warning display in KR stays intact and renders in the equivalent top banner slot.
3. **Banner anatomy and detail sheet:**
   - Banner displays severity color cue (preserving issuer vocabulary, never overwriting national levels such as ECCC Yellow/Orange/Red or Météo-France Green/Yellow/Orange/Red), `event` / `headline`, `issuerLabel`, and formatted local validity window (`effectiveAt`–`effectiveEnd(row)` in viewed `timeZoneId` or issuer zone).
   - Tapping the banner opens an in-app **Warning Detail Sheet** rendering plain-text `headline`, `description`, `instruction` (never raw HTML), exact scope/validity, and an optional external official `sourceUrl (↗)` link (restricted to `http:`/`https:` allowed issuer URLs).
   - **Calm / Unsupported / Unavailable / Offline:** If `warnings` is empty, `state` is `unsupported` or `unavailable`, response is missing/404 (rollout flag off), or viewing an offline weather snapshot, **omit the warning banner silently** (never display a false "no warnings" assurance from offline or unavailable data).

For the #3464 presentation, the selected warning can occupy one of the two forecast messages. The full warning list is also available from the forecast body. Fictional and offline cases must follow the same timing and location rules.

For Météo-France Vigilance, `effectiveAt` gates publication. An interval applies from `onsetAt` through the earlier of `endsAt` and `expiresAt`. A period maximum applies from `periodStartsAt` through `expiresAt`. The Daily marker requires a half-open intersection with the viewed city's civil day and an eligible original issuer. An untimed entry remains readable in the list without a date or marker. Show each original coverage period or maximum separately in local time. The boundary describes published coverage. The forecast message and native share describe a period maximum with its local date. Coverage clocks appear in the original detail. The remainder uses a localized label and a count, including when one other phenomenon remains. Show the strongest confirmed escalation and any qualifying stronger later hazard in the same message. Retain the original freshness for the matched receipt when the issuer is unavailable and the response is empty. A verified, current empty bulletin clears the receipt immediately. Offline cached periods belong in detail only.


| ID | Scenario | Expected Result |
| --- | --- | --- |
| `MN-1` | `deviceRegion == "KR"` native/Web side menu | Side menu shows `specialWeather, nationalWeather, nationalAir`, universal `nullschoolWind`, settings/about/privacy (`KR` menu unchanged) |
| `MN-2` | `deviceRegion == "US"` (or `null`) native/Web side menu while viewing `Buenos Aires (-34.6037, -58.3816)` or `Paris (48.8566, 2.3522)` | Omits `specialWeather, nationalWeather, nationalAir`; shows `officialWarningsLink (↗)` for viewed city and `nullschoolWind (↗)` preserving sign (`orthographic=-58.38,-34.60,3000` / `2.35,48.86,3000`) |
| `MN-3` | `nullschoolWind` tapped with no saved/selected place | Opens `https://earth.nullschool.net/` without crash |
| `MN-4` | Viewed city switches from `Tokyo` (`JP`) to `Madrid` (`ES`); OR `KR` device views `Madrid` (`ES`) with `/warnings` returning (a) `state: "current", warnings: []` vs (b) active AEMET warning | `officialWarningsLink` updates from JMA to AEMET (on non-KR side menu and in forecast footer row when no active warning banner shows). For `KR + Madrid`: (a) calm `current` (`warnings: []`) displays AEMET link in forecast footer; (b) active warning displays Top Contextual Warning Banner (`sourceUrl ↗` in sheet) and omits duplicate footer link; `nullschoolWind` centers on viewed coordinates |
| `MN-5` | Active `CoordinateWarnings` (`state: "current"`, `now < freshUntil`, `effectiveAt <= now < effectiveEnd(row)`, including when `endsAt` is omitted) for `Paris` or `Madrid` | Top contextual warning banner renders above Hourly/Daily forecast; tap opens in-app Warning Detail Sheet with text + `sourceUrl (↗)` |
| `MN-6` | Warning expires (`now >= effectiveEnd(row)` or `now >= freshUntil`) after device sleep, route return, or while screen/detail sheet remains open in foreground | Scheduled deadline evaluation immediately clears banner, open Warning Detail Sheet state (or expiry notice/dismiss), and Daily warning dot without waiting for user input or network refetch |
| `MN-7` | Server `/warnings` returns 404 (flag off), `state: "unsupported"`, `state: "unavailable"`, or client is offline | Banner silently omitted; no false "All clear / No warnings" claim; no "Coming soon" menu row |
| `MN-8` | Late `/warnings` response arrives after user switches viewed city from `Madrid` to `London` | Stale Madrid response discarded; London shows no Madrid warning banner |

---

## 5. Dynamic Hourly and Daily Forecast Surfacing (`FC-1`..`FC-10`)

### 5.1 Country Priority Profiles (Viewed City Country → Allow-List & Priority Rank)

Calendar-month `1..12` branching is prohibited. The **viewed city's country** selects a profile list that defines both the **eligible Tier 1 trigger keys** for that country and their **tie-break priority order** (keys absent from a country's list do not trigger in Tier 1 for that country); international/unmapped cities use `DEFAULT`:

| Viewed Country | Priority Order (Highest → Lowest) | Notes |
| --- | --- | --- |
| `KR` | `warning, aqi, wind_gust, uv, heat_feels, pollen` | Retains KMA domestic detail cards & `Air` tab |
| `JP` | `warning, pollen, wbgt_heat, uv, wind_gust, aqi, heat_feels` | Prioritizes pollen (when valid/in-season) and `wbgtC` heat stress |
| `US` | `warning, heat_feels, uv, aqi, wind_gust, pollen, night_heat` | Captures Phoenix heat/UV, Seattle/coastal wind, wildfire AQI |
| `DE` | `warning, pollen, wind_gust, aqi, uv, heat_feels, night_heat` | Prioritizes pollen & gusts |
| `GB` | `warning, wind_gust, pollen, uv, aqi, heat_feels` | Hourly dry-window clarity via precip % + mm alongside wind & seasonal pollen |
| `CA` | `warning, heat_feels, aqi, wind_gust, uv, pollen` | Emphasizes wind chill / humidex divergence and smoke AQI |
| `AU` | `warning, uv, wind_gust, heat_feels, pollen, aqi` | Emphasizes `UV >= 3` sun-protection window & gusts |
| `FR` | `warning, night_heat, heat_feels, aqi, wind_gust, pollen, uv` | Highlights overnight heat (`daily.low >= 20°C`) & AQI |
| `BR` | `warning, heat_feels, uv, aqi, wind_gust, pollen` | Paired with hourly/daily `mm` precipitation clarity |
| `ES` | `warning, night_heat, heat_feels, uv, aqi, wind_gust, pollen` | Night heat + UV + AEMET warnings |
| `MX` | `warning, aqi, uv, heat_feels, wind_gust, pollen` | AQI (`O3`/PM) + high-altitude UV |
| `CH` | `warning, pollen, wind_gust, uv, heat_feels, aqi` | Real-time pollen + gusts/visibility |
| `AT` | `warning, wind_gust, pollen, heat_feels, uv, aqi` | Gusts + pollen + diurnal contrast |
| `BE` | `warning, pollen, wind_gust, aqi, uv, heat_feels` | Commute gusts + pollen |
| `IE` | `warning, wind_gust, pollen, uv, aqi, heat_feels` | Atlantic gusts + dry-window precip + seasonal pollen |
| `NZ` | `warning, uv, wind_gust, heat_feels, pollen, aqi` | `UV >= 3` window + coastal gusts |
| `PT` | `warning, wind_gust, uv, heat_feels, aqi, pollen` | Coastal gusts + UV/heat |
| `AR` | `warning, wind_gust, heat_feels, uv, aqi, pollen` | Frontal wind direction/gusts + heat |
| `CL` | `warning, aqi, uv, wind_gust, heat_feels, pollen` | Diurnal spread + AQI + high UV |
| `CO` | `warning, heat_feels, uv, wind_gust, aqi` | Hourly/daily `mm` precip + thermal/UV (`CO` has no pollen feed) |
| `UY` | `warning, wind_gust, heat_feels, uv, aqi` | Coastal wind/gusts + feels-like (`UY` has no pollen feed) |
| `DEFAULT` (`null`/other) | `warning, heat_feels, wind_gust, uv, aqi, pollen, night_heat` | Universal fallback |

### 5.2 Three-Tier Dynamic UI Layout

The [#3464 consumer specification](issue-3464.md#one-selection-per-place-and-instant) supersedes the parallel promotion strip. Hourly and Daily use one ordered set of up to two messages for the same place and instant. Preserve the chart, time and date choices, provider context and local warning/air routes below those messages. A daily range labels high and low explicitly and uses the civil date. A same-hour comparison names its comparator and distinguishes a reference time from an observed reading.

#### Tier 1 — Top Contextual Strip (`max = 2` items above Hourly/Daily chart; `0` items on calm days)
1. **Slot 1 (reserved when active):** Active Official Warning Banner (`MN-5` or KR KMA special). When Slot 1 is present, at most **1** additional threshold chip may appear below it. When no warning is active, at most **2** threshold chips appear.
2. **Objective Threshold Triggers** (evaluated strictly over canonical pre-conversion SI values on current/next-24h responses before formatting into user display units):
   - `aqi`: `AirKorea grade >= 3` (`airkorea`/`airkorea_who`), OR US EPA (`airnow`/`aqicn`/`indexes.local` when `code` uses EPA scale) `aqi >= 101` (USG+), OR OpenWeather `indexes.owm >= 4`, OR Google Universal AQI (`indexes.uaqi`, `0..100` inverted scale where `100` = Excellent, `0` = Poor) next-12h minimum **`indexes.uaqi <= 39`** (`Low` `20–39` or `Poor` `0–19`). Tapping navigates to `Air` tab (`KR`) or opens in-place Air Detail Sheet (`non-KR`).
   - `wbgt_heat`: `wbgtC >= 25.0` in `hourlyDetails` (next 24h max). Displays peak `wbgtC` & risk tier.
   - `heat_feels`: `abs(feelsLikeC - tempC) >= 3.0` in canonical Celsius (`>= 5.4°F` delta in Fahrenheit, evaluated before rounding) at current or next-12h peak. Displays current/peak feels-like in user's `temperatureUnit`.
   - `uv`: for `AU`, `NZ`, and `CL`, any remaining daytime contiguous window today with `uvIndex >= 3` emits a single `uv` chip (`UV >= 3 · HH:mm–HH:mm`, noting peak if `>= 6`); for all other countries, `uv` triggers only when `uvIndex >= 6` (current or today's `hourlyDetails` / `daily` max). Never emit more than one `uv` chip.
   - `wind_gust`: evaluate `hourlyDetails[].windGustMps >= 10.8` (m/s) over next 24h; if `windGustMps` is absent for an hour, evaluate canonical pre-conversion sustained wind `windMps >= 10.8` m/s (captured before user-unit conversion so `bft` never requires inverse conversion). Label chip `"Wind gusts"` when triggered by `windGustMps` and `"Strong wind"` when triggered by sustained-wind fallback, formatted in user's `windSpeedUnit` (`m/s`, `km/h`, `mph`, `kt`, or `Bft`).
   - `pollen`: valid unexpired `CoordinatePollenForecast` (today's `dateLocal` for `cams_europe` with max concentration `>= 10` `grains/m³`, or matched `dateUtc` for `google` with max `index >= 3`) OR KMA domestic `grade >= 2`.
   - `night_heat`: `daily` today/tonight canonical `low >= 20.0°C` (`68.0°F`) for countries whose priority list includes `night_heat`.

#### Tier 2 — Inline Hourly Metric Switcher (Segmented Pills above Hourly Chart/Strip)
Keep the default Hourly chart/list unobscured (`Weather`: time, icon, temp, precip `%` and `mm`/`in` when present). Render optional inline switcher pills immediately above the hourly view **only for dimensions that have valid data in the viewed city's payload**:
- `Weather` *(always shown, default)*: existing temperature chart + precipitation probability & amount (`mm` / `in`, `1 in = 25.4 mm`).
- `Wind & Gusts` *(shown when hourly `wind` or `hourlyDetails[].windGustMps` or `windDegrees` exists)*: sustained wind speed, peak `windGustMps` (distinctly labeled from sustained wind; omitted when absent), and directional arrow (`windDegrees`).
- `Feels · UV · Humidity` *(shown when `feelsLike`, `humidity`, `uvIndex`, or `wbgtC` exists)*: apparent temperature curve/row, relative humidity, `uvIndex`, and `wbgtC` (only when `hourlyDetails[].wbgtC` is supplied).
- `Air & Pollen` *(shown when `air[]`, `CoordinateAirForecast` rows, `CoordinatePollenForecast`, or KMA pollen exists)*: hourly `AQI` / `PM2.5` / `O3` trend and today's valid pollen summary.

*Interaction invariant:* Switching pills updates the hourly display in place without triggering new network requests or altering the selected city/tab, and resets to `Weather` if and only if the user switches to a city whose payload lacks backing data for the currently active pill.

#### Tier 3 — Daily Forecast Surface Enhancements
- Render **diurnal temperature range bar** per day row (visually highlighting large day-night spreads and `low >= 20°C` tropical-night lows when applicable).
- Show daily precipitation **probability (%) and forecast amount (`mm`/`in`)** side by side when available (avoiding single-icon rain pessimism).
- Show conditional per-day micro-badges only when supported and triggered:
  - Daily max `UV >= 6` badge
  - Active official warning dot on dates intersecting `CoordinateWarnings` validity window (`effectiveAt`–`effectiveEnd(row)`)
  - Valid daily pollen indicator (`PL-1`..`PL-3`, omitted on non-matching/empty days)

| ID | Condition / Action | Expected Result |
| --- | --- | --- |
| `FC-1` | Calm mild city (`no warnings`, `AQI good` (`airkorea grade <= 2`, `EPA AQI < 101`, `owm <= 3`, `uaqi >= 60`), `wbgtC` absent or `< 25.0°C` over next 24h, `abs(feelsLikeC - tempC) < 3.0°C`, `UV < 3`, `gust < 10.8 m/s`, `windMps < 10.8 m/s`, `no elevated pollen`, `low < 20°C`) | Tier 1 contextual strip renders **0 items** across all 21 countries (including `JP` `wbgtC` and `AU`/`NZ`/`CL` `UV`); Hourly opens directly into default `Weather` view without clutter |
| `FC-2` | Same device views `Seoul` (`KR`), `Tokyo` (`JP`), and `Paris` (`FR`) with 4 triggers active simultaneously (`aqi`, `wbgt_heat`, `night_heat`, `wind_gust`) | Tie-breaker + allow-list ranks Tier 1 keys identically as `KR`: `["aqi", "wind_gust"]`; `JP`: `["wbgt_heat", "wind_gust"]`; `FR`: `["night_heat", "aqi"]` (each `<= 2` items) |
| `FC-3` | `Tokyo` has `hourlyDetails[].wbgtC = 27.5` and `uvIndex = 7`, `Madrid` has `uvIndex = 8`, `KMA` city lacks `hourlyDetails` | Tier 2 pills render only backed tabs (`Feels · UV · Humidity` shows `WBGT` for Tokyo, omits `WBGT` for Madrid; `Wind & Gusts` still renders if hourly `wind` exists, omitting gust line when `windGustMps` absent) |
| `FC-4` | `Sydney` or `Auckland` daytime `uvIndex >= 3` (e.g. `10:00–16:00`, with or without peak `>= 6`) | Tier 1 shows a single `uv` chip (`UV >= 3 · 10:00–16:00`) when remaining today window is active/upcoming (never 2 UV chips) |
| `FC-5` | `Phoenix` or `Minneapolis` with `abs(feelsLikeC - tempC) >= 3.0°C` (`>= 5.4°F`) | Tier 1 elevates `heat_feels` chip formatted in user's `temperatureUnit` (`°C` or `°F`) |
| `FC-6` | User toggles Hourly pill `Weather → Wind & Gusts → Feels · UV · Humidity` | Renders gusts distinctly from sustained wind in user's `windSpeedUnit` with 0 extra network calls; resets to `Weather` only if newly selected city lacks backing fields for the active pill |
| `FC-7` | Daily rows with `low >= 20°C` or large diurnal span (e.g., `Santiago` 3°C–22°C, `Paris` 21°C low) + precip `mm` | Range bar scales accurately across the 7–10 day min/max envelope; precip `%` and `mm`/`in` (`1 in = 25.4 mm`) appear together without raw `"null"` |
| `FC-8` | Zero calendar-month hardcoding check | Threshold chips trigger identically in an unseasonable winter heatwave or spring frost based solely on data values, never calendar month branches |
| `FC-9` | Parity fixture matrix evaluated across TS, Swift, and Kotlin domain modules | Identical Tier 1 ordered keys and Tier 2 pill IDs across `m/s`/`km/h`/`mph`/`bft`, `°C`/`°F`, `mm`/`in`, sustained-wind fallback vs `windGustMps`, Google `uaqi = 40` (no chip) vs `39` (`["aqi"]`), and `JP` (`Tokyo`) `wbgtC = 24.9` (`[]`) vs `25.0` (`["wbgt_heat"]`) |
| `FC-10` | VoiceOver / TalkBack / Keyboard focus across Tier 1 chips and Tier 2 pills | Inline Tier 1 chips and Tier 2 pills enforce `>= 44x44` pt (iOS), `>= 48x48` dp (Android), `>= 44x44` CSS px (WebApp), semantic tab/selected state on pills, accessible label describing metric & unit *(bottom floating `TabMenu` retains `>= 48x48` dp/pt in `TB-5`)* |

---

## 6. Pollen, Air Quality, and Data Provenance Integrity (`PL-1`..`PL-6`)

Server1 coordinate pollen routing (`server/lib/pollen/coordinateForecast.js:7-23`) prefers `cams_europe` in the 9 European markets (`AT, BE, CH, DE, ES, FR, GB, IE, PT`) when enabled and falls back to `google` across all 19 supported focus markets (the 21 managed countries except `CO` and `UY`) when `POLLEN_MONTHLY_REQUEST_CAP > 0`. Clients MUST render coordinate pollen strictly by `payload.source` (`"cams_europe"` vs `"google"`), never switching format by country code alone.

1. **`cams_europe` (`AT, BE, CH, DE, ES, FR, GB, IE, PT`, PR `#3305`):**
   - Display `dateLocal` formatted as local calendar day (including DST `23–25h` indicator only in metadata/detail if useful, never shifting day), species labels, daily max `concentration` with explicit `grains/m³` unit and `daily-max` basis, `referenceTime`, and `attribution` (`CC BY 4.0`).
   - **Hard invariant:** Never map or convert `grains/m³` concentrations into fabricated `0..5` or KMA `0..3` risk grades.
2. **`google` (supported across 19 focus markets when `POLLEN_MONTHLY_REQUEST_CAP > 0`):**
   - Display species `index` (`0..5`), `inSeason` when present, `attribution` (Google Maps), and explicitly label dates as **`UTC date (dateUtc)`** until `#3304` delivers local civil-day commercial coverage.
3. **`KMA` domestic pollen (`KR` `pollenOak`, `pollenPine`, `pollenWeeds` on the weather body):**
   - Preserve existing `0..3` grade rendering and popups completely **independently** of `coordinatePollenForecastAvailable` / `pollenForecastAvailable`.
4. **Silent omission on missing/expired/unsupported coordinate pollen (`PL-4`):**
   - Applies to **coordinate pollen UI only** (never suppressing `KMA` domestic `0..3` fields in item 3): if `coordinatePollenForecastAvailable` is absent/false, `/pollen-forecast` returns `{available: false}` / 404, payload fails normalization, freshness age is out of range (`age >= 86_400_000 ms` [24h] or `age < -60_000 ms`, matching `packages/weather-core/src/index.ts:275-276`), or country lacks coverage (`CO`, `UY`), silently omit coordinate pollen cards, Tier 1 coordinate pollen chips, and pollen rows — **never display `0`, `"Low"`, or `"None"`**.
5. **Observed vs. Forecast separation (`PL-5`):**
   - Air quality details (`Air` tab and non-KR Air Detail Sheet) clearly separate **Observed** (`station.name`, `observedAt`, standard name e.g. `AirKorea` / `US EPA` / `OWM`) from **Forecast** (`CoordinateAirForecast` rows with `at` timestamp and `source` attribution).
   - Precipitation retains `precipitationBasis` (`observed`, `partial`, `approx`, `forecast`) and never sums past observed amounts with future forecast amounts.
6. **Palette separation (`PL-6`):**
   - Official weather warning banners use hazard severity styling distinct from pollen concentration/index badges so users never confuse an official meteorological warning with a seasonal pollen reading.

| ID | Input / State | Expected Provenance Behavior |
| --- | --- | --- |
| `PL-1` | `cams_europe` response for Berlin (`dateLocal: "2026-04-15"`, `BIRCH: 142.5 grains/m3`, `CC BY 4.0`) — OR European fallback `google` payload (`source: "google"`) | Dispatches strictly on `payload.source`: `cams_europe` renders `dateLocal`, `142.5 grains/m³` (never `0..5`), `daily-max` / `referenceTime`, `CC BY 4.0`; `google` fallback renders `0..5` index + `(UTC)` date |
| `PL-2` | `google` response for Tokyo (`dateUtc: "2026-03-10"`, `JAPANESE_CEDAR index: 4`, `inSeason: true`) | Renders `0..5` index + species + Google attribution + explicit `(UTC)` date indicator |
| `PL-3` | `KR` KMA weather with `pollenPine = 2`, `pollenOak = 0` AND missing `coordinatePollenForecastAvailable` (flags off) | Retains KMA `0..3` scale & popup unconditionally without suppression by coordinate pollen flag state |
| `PL-4` | Bogotá (`CO`), Montevideo (`UY`), disabled server flag (`404` / `available: false`), or stale coordinate payload (`age >= 24h`) | Coordinate pollen UI omitted silently; zero fabricated `"0"` or `"Low"` badges |
| `PL-5` | Overseas city with no `air[]` station (`w.air = []`) but valid `CoordinateAirForecast` (`source: "openweather"`) | In-place Air Detail Sheet / Air view marks hourly values explicitly as **Forecast** (`OpenWeather`) with `attribution`, never disguised as live ground-station observations |
| `PL-6` | Simultaneous active AEMET warning (`Madrid`) and `cams_europe` pollen (`Madrid`) | Warning banner and pollen badge use visually distinct container/color tokens and separate agency vs. pollen attribution |

---

## 7. User Scenarios (`SC-1`..`SC-8`)

| ID | User | Goal | Prerequisites | Steps | Expected | Failure / Edge Path | Spec IDs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `SC-1` | Korean user (`ko-KR`) | Use familiar KR weather & air experience | `deviceRegion = "KR"`, saved `Seoul` | Launch app, inspect bottom tabs, open side menu, tap `Air` | 4 bottom tabs (`Locations, Hourly, Daily, Air`), KR nationwide menus + Seoul-centered Wind Map (`↗`) | Viewing `Tokyo` on `ko-KR`: keeps 4 tabs, shows Tokyo weather/air or unavailable notice & forecast footer JMA link (`↗`) | `RG-1, TB-1, TB-6, MN-1, MN-4` |
| `SC-2` | US/JP/EU user (`en-US`, `ja`, `de-AT`) | Check forecast without dead `Air` tab | `deviceRegion != "KR"` (including bare `"ja"` → `null`, `"de-AT"` → `"AT"`), persisted `startupPage = "3"` | Cold launch, open Settings → Startup Page, open side menu | Opens onto `Hourly` (3 tabs only; WebApp `hourly\|daily\|overview`); `Air` omitted from Startup options; `de-AT` keeps `AT` region without `DE` `mb` fallback | Direct `/air/<place>` or `/air/<place>?from=link` redirects cleanly to `/weather/<place>/hourly` preserving `from=link` and loading zero disallowed ads | `RG-2, RG-5, TB-2, TB-3, TB-4` |
| `SC-3` | Traveler viewing `Paris` or `Madrid` | Check active official weather warnings | Server `/warnings` returns active `FR` Vigilance or `ES` AEMET CAP (`state: "current"`, with or without `endsAt`) | Open `Paris` Hourly view, tap top warning banner, wait past `effectiveEnd` / `freshUntil` | Top banner renders `event`, `issuerLabel`, local validity; tap opens Warning Detail Sheet with text & `sourceUrl (↗)` | Switching quickly to `London` discards late `Madrid` response; passing `effectiveEnd` / `freshUntil` clears banner, open detail sheet, and daily dot immediately via timer/resume | `MN-5, MN-6, MN-7, MN-8` |
| `SC-4` | User viewing overseas country without active warning banner (`Tokyo`, `Chicago`, `Buenos Aires`, or calm `Madrid` with `warnings: []`) — on any device including `KR` | Reach official agency warnings & local wind map | Server `/warnings` returns 404, `unsupported`, `unavailable`, or calm `current` (`warnings: []`) | Open Hourly view, check side menu (non-KR) or forecast footer (`KR` and non-KR when no active banner shows), tap `Official Warnings (↗)` and `Wind Map (↗)` | No false banner or empty menu; `Official Warnings (↗)` opens JMA/NWS/SMN AR/AEMET; `Wind Map (↗)` opens centered on viewed city coordinates (`toFixed(2)`, preserving `-` sign) | No saved city selected: `Wind Map (↗)` opens root `earth.nullschool.net`; unknown country omits agency link; active warning banner hides redundant footer link | `MN-2, MN-3, MN-4, MN-7` |
| `SC-5` | Commuter in `Berlin` or `Tokyo` during hazard season | Spot high pollen, WBGT, or gusts fast | `Berlin` has `cams_europe` `BIRCH = 85 grains/m³`; `Tokyo` has `wbgtC = 28°C` & `uvIndex = 8` | Open Hourly view, switch Tier 2 pills (`Weather` → `Feels · UV · Humidity` → `Wind & Gusts`) | Tier 1 promotes top `<= 2` country-prioritized chips; Tier 2 shows `grains/m³` (never 0–5), `WBGT`, gusts in user units | Calm off-season day (`UV < 3` etc.): Tier 1 shows 0 items; `Wind & Gusts` pill hides gusts if `windGustMps` absent; switching to city missing active pill's backing data resets pill to `Weather` | `FC-1, FC-2, FC-3, FC-6, FC-8, PL-1, PL-4` |
| `SC-6` | Non-KR user with poor AQI (`Mexico City` / `Santiago`) | Inspect pollutants without 4th tab | `deviceRegion = "MX"` (3 tabs), elevated EPA AQI `135` | See Tier 1 AQI chip on Hourly, tap chip | Opens in-place Air Detail Sheet with station/forecast separation & attribution; closing returns to Hourly | Missing station (`w.air = []`) + valid `CoordinateAirForecast`: shows forecast attribution clearly; both absent omits chip | `TB-7, TB-8, FC-2, PL-5` |
| `SC-7` | User in `Sydney`, `Auckland`, or `Santiago` | Read UV window & diurnal range | `Sydney` daytime `uvIndex >= 3`; `Santiago` `3°C–22°C` + `mm` rain | Open Hourly & Daily views | Tier 1 shows single `UV >= 3` time window; Daily shows diurnal range bar + precip `%` & `mm` together | Nighttime hours (`uvIndex < 3` all remaining hours): omits UV window chip | `FC-4, FC-7` |
| `SC-8` | Accessibility / multi-form-factor user | Navigate 3-tab shell & inline pills | Android TalkBack / iOS VoiceOver / large font / foldable width / landscape | Navigate bottom tabs, banner, Tier 1 chips, Tier 2 pills | Bottom `TabMenu` `>= 48x48` dp/pt; inline Tier 1/2 chips/pills `>= 44x44` pt (iOS) / `48x48` dp (Android) / `44x44` px (Web); semantic tab selection, `#3246` banner strip & `#3280` safe area preserved | — | `TB-5, FC-10` |

---

## 8. Verification Approach

- **Cross-Platform Domain Parity (PR-1):** Shared JSON golden fixture matrix tested identically by `vitest` (`packages/weather-core`), `swift test` (`TWDomainTests`), and Gradle JVM tests (`core-domain`), covering every `RG-*`, `TB-1..3`, `MN-1..4`, `FC-1..5`, `FC-8`, `FC-9`, and `PL-1..4` case, plus full iOS (`xcodebuild ... build-for-testing`) and Android (`./gradlew assembleDebug test :app:compileDebugAndroidTestKotlin`) target compilation verifying additive `deviceRegion: String?` compatibility without `RX-3`/`RX-4` changes.
- **WebApp (PR-2):** `npm run typecheck`, `npm test` (`vitest`), `npm run test:e2e` (Playwright), and `npm run test:e2e:ads` verifying `#3277` clean-address + AdSense eligibility (`from=link` zero script/push checks on source & destination under non-KR `/air` and `/loc?view=air` redirects, `TB-4`), plus axe accessibility checks (`FC-10`).
- **Native Android & iOS (PR-3, PR-4):** Platform unit/UI tests (Compose test rules / Robolectric on Android; Swift Testing / XCTest + Simulator layout checks on iOS) migrating callers from compatibility `region` wrappers to nullable `deviceRegion` (updating legacy `"KR"` fallback tests `ShellLogicTest`/`SettingsHandoffTest`/`AppLanguageTests`/`ShellTests`) and covering 3-tab vs 4-tab `#3246` floating menu geometry (Android: the `#3392` full-width tab bar), `#3280` foldable safe areas, warning banner expiry timer/discard, Tier 1/2/3 rendering (`FC-6`, `FC-7`, `FC-10`), forecast footer warning link, and inline Air Detail Sheet (`TB-5, TB-7, SC-1..SC-8`).

## 9. Open Dependencies and Assumptions

1. **Server1 rollout flags vs. numeric cap (`server/.env.example`):** Boolean feature flags (`CAMS_EUROPE_POLLEN_ENABLED=false`, `METEOFRANCE_VIGILANCE_ENABLED=false`, `AEMET_WARNINGS_ENABLED=false`) default to `false` and the Google Pollen cap (`POLLEN_MONTHLY_REQUEST_CAP=0`) defaults to integer `0`; client UI assumes silent omission until enabled per operations rollout.
2. **Non-EU civil-day pollen (`#3304`):** Until resolved, non-EU Google Pollen retains `dateUtc` explicit labeling when enabled (`PL-2`).
3. **7-language catalog sweep (`#2613` / `#2612` / `flimsy-elk`):** New UI strings added here (Tier 1/2 labels, Air Detail Sheet, Warning Detail Sheet, `officialWarningsLink`) must first pass in `en` and `ko` catalogs (with safe fallback to `en`) and merge cleanly with the 7-language catalog rollout.
4. **Foldable safe-area work (`#3280`):** Open PRs `#3303`/`#3306` touch iOS/Android safe-area columns; Tier 1 banners, Tier 2 horizontal pills, and the 3-tab floating menu must fit within those safe-area columns.
