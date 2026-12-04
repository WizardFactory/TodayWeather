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
| Device region resolution | `web/src/locale.ts` returns `null` for missing/unmanaged regions; iOS `AppLanguage.region` and Android `AppLanguage.region` fall back to `"KR"`, and iOS `ShellLocale` evaluates `AppLanguage.webLanguages(preferredLanguages)` (which strips/rewrites tags like `de-AT → de-DE`, `ja-JP → ja`). | All three surfaces share the `detectRegion` algorithm: 21 `MANAGED_REGIONS` or `null` (international default), **never `"KR"`** on missing/unmanaged tags. iOS resolves `deviceRegion` before WKWebView tag minimization. |
| 4th page (`Air`) | Native iOS (`ShellTab`) and Android (`Tab`) always render 4 tabs (`Locations, Hourly, Daily, Air`); WebApp always renders `Air` in the sidebar and `view-tabs`. | Retained **only when `deviceRegion == "KR"`**. All 20 non-KR managed countries and `null` show 3 tabs (`Locations, Hourly, Daily` on native; `hourly \| daily \| overview` on WebApp) and open an in-place Air Detail Sheet on tap from inline air indicators. |
| Side menu & wind map | Native hides `specialWeather, nationalWeather, nationalAir, nullschoolWind` outside `KR`; WebApp shows all KR nationwide/warning menus regardless of country and links to `https://earth.nullschool.net/` (Web) or Korea-centered URL (native). | `specialWeather, nationalWeather, nationalAir` (and WebApp `/nation/*`, KR `/warnings` nav items) stay `KR`-only. `nullschoolWind` becomes universal and opens centered on the viewed location. Unintegrated regional menus are omitted (`Silent Omission`); non-KR menus add a verified `officialWarningsLink (↗)` for the viewed city's country. |
| Official warnings | Server1 serves KMA for `KR` and `/warnings` for `FR` (#3083) and `ES` (#3107); only `CoordinateWarnings` clients exist without forecast top-banner UI. | Active warnings for the **viewed location** render as a top contextual banner on Hourly/Daily screens (when `CoordinateWarnings` returns `state: "current"` active rows or KR KMA special warnings apply), opening a detail sheet with official `sourceUrl`. |
| Hourly & Daily surfacing | Overseas `hourlyDetails` (#3077), `CoordinateAirForecast` (#3082), `CoordinatePollenForecast` (#3082 / #3305) are decoded by clients without regional emphasis or inline metric switching. | 3-tier dynamic layout driven by **viewed location** country priority profile + objective thresholds (Tier 1 contextual top strip max 2 items, Tier 2 inline hourly metric pills, Tier 3 daily range bar + precip mm + conditional badges). |
| Pollen UI | WebApp/native only render legacy KMA `pollenOak/Pine/Weeds` on `0..3` scale. | Conditionally render `cams_europe` (`dateLocal`, `grains/m³`, `daily-max`, CC BY 4.0) and `google` (`dateUtc`, `0..5` index) alongside KMA `0..3`, omitting UI when absent, expired (`≥ 24h`), or server flags are disabled. |

**Explicitly retained:** Native floating rounded bottom menu geometry, fixed banner strip above the menu, non-interactive gap, keyboard/foldable safe-area rules ([specs/issue-3246.md](issue-3246.md), `#3280`); WebApp clean-address HMAC policy and AdSense in-feed slot rules ([specs/issue-3277.md](issue-3277.md)); KMA domestic middleware/storage (`DB_DATA_VERSION`); all existing unit choices saved by users.

**Explicitly excluded:** 7-language translation catalog changes and Chinese removal (`#2612` / `flimsy-elk`), legacy Cordova (`client/`), non-European civil-day pollen acquisition (`#3304`), new backend feed acquisitions beyond `#3077`/`#3082`/`#3083`/`#3107`/`#3305`, production feature-flag enablement on `tw-svc`, and store territory expansion / localized App Store screenshots.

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
3. Scan `tags` in order: for the first tag whose lowercase language subtag equals `primary` and contains a 2-letter ASCII region subtag (`^[A-Za-z]{2}$`, ignoring 4-letter script subtags such as `Hans`/`Hant` and numeric regions), normalize that region subtag to uppercase.
4. If the extracted region is in `MANAGED_REGIONS`, return that code (e.g. `"KR"`, `"AT"`). Otherwise return `null` (international default). Never fall back to `"KR"` when no region subtag exists.
5. **Platform-specific iOS ordering constraint (`ios/TodayWeather/Shell/AppLaunch.swift`):** `ShellLocale` MUST compute `deviceRegion` directly from raw `preferredLanguages` (with fallback to `Locale.current.region?.identifier` only when `preferredLanguages` yields `null` and `Locale.current` has a managed region), **before** `AppLanguage.webLanguage(preferredLanguages)` rewrites tags for WKWebView compatibility (`de-AT → de-DE`, `ja-JP → ja`, `en-KR → en-US`). Retain `webLanguage` and `acceptLanguage` separately if needed for HTTP `Accept-Language`.
6. Update legacy native tests (`AppLanguageTests`, `ShellLogicTest`, `ShellTests`) that previously asserted `"KR"` fallback for bare `["en"]` / `["ja"]` / `[]` or WebKit-rewritten `["en-KR"]` → `"US"`. Verify callers of `Units.defaults(region:)` (`NationScreens.swift`, `SettingsPages.swift`, `AppState.swift`) and analytics defaults (`TrafficType`) accept `String?` (`null` → international default, `KR` → `KR`).

| ID | Input `tags` | Expected `deviceRegion` | Notes |
| --- | --- | --- | --- |
| `RG-1` | `["ko-KR", "en-US"]` | `"KR"` | Managed Korea shell applies |
| `RG-2` | `["ko"]`, `["en"]`, `["ja"]`, `[]` | `null` | Missing region uses international default, never `"KR"` |
| `RG-3` | `["de", "en-US"]` | `null` | Secondary tag with different primary language is ignored |
| `RG-4` | `["fr-CA", "en-US"]` | `"CA"` | Non-KR managed Tier 1 country |
| `RG-5` | `["de-AT"]` on iOS (`Locale.preferredLanguages`) | `"AT"` | Must not be overwritten to `"DE"` by `AppLanguage.webLanguage` |
| `RG-6` | `["zh-Hant-TW"]`, `["vi-VN"]`, `["en-SG"]` | `null` | Unmanaged countries fall back to international default |

---

## 3. 4th Page (`Air`), Bottom Tabs, Startup Fallback, and WebApp Parity (`TB-1`..`TB-8`)

### 3.1 Tab Bar / Navigation Availability by `deviceRegion`

- **Native iOS (`ShellTab`, `TabMenu` in `BottomAreaView.swift`) and Native Android (`Tab`, `TabMenu` in `Shell.kt`):**
  - `deviceRegion == "KR"`: 4 tabs in order `[LOCATIONS, HOURLY, DAILY, AIR]` (`search, forecast, dailyforecast, air`).
  - `deviceRegion != "KR"` (20 non-KR countries + `null`): 3 tabs in order `[LOCATIONS, HOURLY, DAILY]`.
  - Floating menu layout invariants (`#3246`, `#3280`): retain pill shape (`28` dp/pt menu radius, `24` dp/pt selected pill), minimum `48x48` target size, label wrapping, fixed/floating banner strip directly above the menu, non-interactive gap, and high-contrast/VoiceOver/TalkBack selected semantics (`3` tabs split the menu width evenly up to `600` dp/pt max width).
- **WebApp (`web/src/App.tsx`, `web/src/Weather.tsx`, `web/src/addresses.ts`, `web/src/ads/eligibility.ts`):**
  - `deviceRegion == "KR"`: sidebar displays `nav.weather`, `nav.air`, `nav.locations`, `nav.nationWeather`, `nav.nationAir`, `nav.warnings`, plus universal `nav.windMap (↗)`; weather `view-tabs` displays `["hourly", "daily", "air", "overview"]` (`overview` hidden on shared link preview as today).
  - `deviceRegion != "KR"`: sidebar displays `nav.weather`, `nav.locations`, `nav.officialWarnings (↗)` (when viewed city country has a verified portal), `nav.windMap (↗)`; omits `nav.air`, `nav.nationWeather`, `nav.nationAir`, and KR `nav.warnings`. Weather `view-tabs` displays `["hourly", "daily", "overview"]` (`overview` omits the 4th-page `airPath` jump button).

### 3.2 Startup Page and Non-KR Air Access

- **Non-destructive fallback:** If persisted `settingsInfo.startupPage == "3"` (native) or `settings.startup === "air"` (WebApp) on a device where `deviceRegion != "KR"`:
  - Stored preference is **preserved** on disk (not silently overwritten).
  - Read-time routing (`StartupPage.tab`, `PlaceRows.startTab`, Web `routeFor`/`weatherRoute`) resolves to `HOURLY` (`"hourly"`).
- **Settings list:** When `deviceRegion != "KR"`, Settings → Startup Page list (`SettingLists` on native; `<select>` in `web/src/App.tsx:SettingsPage`) omits the `"3"` / `"air"` (`LOC_AIR_INFORMATION`) option.
- **Direct routes & deep links on non-KR:**
  - WebApp: navigating to `/air/:segment` when `deviceRegion != "KR"` redirects via `replace: true` to `/weather/:segment/hourly` (preserving clean-address guarantees so no orphaned `AdSlot placement="air"` renders; `web/src/addresses.ts` and `web/src/ads/eligibility.ts` remain enforced). Visiting `/nation/*` or KR `/warnings` directly on non-KR still renders or falls back cleanly without crashing—no `AdSlot` attaches (`EL-6`).
  - Native deep links (`specs/deeplink.md`): if an external deep link opens `WeatherView.AIR` on a non-KR device, route to `HOURLY` and automatically present the **In-Place Air Detail Sheet** (`TB-7`) when air data exists.
- **In-Place Air Detail Sheet (non-KR replacement for 4th tab):**
  - Tapping the inline air quality orb/chip/card on `HOURLY`, `DAILY`, or `overview` opens the `Air` tab when `deviceRegion == "KR"`, and opens a modal/drawer **Air Detail Sheet** in place when `deviceRegion != "KR"` (showing current `AirStation` readings, `observedAt`, station name, `airSummary`, and hourly `CoordinateAirForecast` rows + `attribution`).

| ID | Condition / Action | Expected Result |
| --- | --- | --- |
| `TB-1` | `deviceRegion == "KR"` on Web, iOS, Android | 4 tabs (`Locations, Hourly, Daily, Air`); Web `view-tabs` has `hourly, daily, air, overview`; Settings Startup Page offers `Air` |
| `TB-2` | `deviceRegion == "US"` (or `"JP"`, `"DE"`, `null`) on Web, iOS, Android | 3 native floating tabs (`Locations, Hourly, Daily`); Web `view-tabs` omits `air` (`hourly, daily, overview`); Settings Startup Page omits `Air` |
| `TB-3` | Non-KR device with persisted `startupPage = "3"` (`"air"`) | App launches onto `Hourly`; stored preference remains `"3"`/`"air"` unless user edits it in Settings |
| `TB-4` | Non-KR WebApp opens `/air/tokyo` or `/air/s_<key>` directly | Redirects (`replace: true`) to `/weather/tokyo/hourly` or `/weather/s_<key>/hourly`; zero `air` `AdSlot` mounts |
| `TB-5` | Non-KR native floating 3-tab menu with `#3246` anchored banner and `#3280` foldable safe-area / large font / TalkBack / VoiceOver | 3 tabs distribute evenly (`≤ 600` dp/pt), targets `≥ 48x48`, selected indicator & accessibility traits intact, banner strip & gap unchanged |
| `TB-6` | `KR` device viewing overseas city (`Tokyo`, `New York`, `Paris`) | `Air` 4th tab remains visible and displays overseas air observation/forecast or explicit unavailable state (`airSummary` / `CoordinateAirForecast`) |
| `TB-7` | Non-KR user taps inline air quality chip/summary on `Hourly`/`Daily` (or opens `/air` deep link on native) | Opens in-place Air Detail Sheet with current station/forecast/attribution instead of missing tab; dismissing returns cleanly to Hourly/Daily |
| `TB-8` | WebApp `overview` on non-KR (`view-tabs`) | `overview` renders without the `airPath` 4th-page link button; tapping air summary panel opens the in-place Air Detail Sheet |

---

## 4. Side Menu, Top Contextual Warning Banner, and External Links (`MN-1`..`MN-8`)

### 4.1 Side Menu Row Visibility and Target Resolution

| Menu Item | Visibility Rule | Target / Behavior |
| --- | --- | --- |
| `specialWeather` (`기상특보`), `nationalWeather` (`전국날씨`), `nationalAir` (`전국미세먼지`) | `deviceRegion == "KR"` only | Existing KMA/national views (unchanged). |
| `nullschoolWind` (`바람 지도 ↗`) | **All regions** (universal; `krOnly = false`) | Opens system browser (`↗`) at `https://earth.nullschool.net/#current/wind/surface/level/orthographic={lon},{lat},3000` where `{lon},{lat}` are the viewed place's coordinates rounded to 2 decimals; falls back to `https://earth.nullschool.net/` if no place is selected. |
| `officialWarningsLink` (`현지 공식 기상특보 ↗`) | Shown when `deviceRegion != "KR"` (or on WebApp non-KR sidebar) **and** the viewed city's country is in the 21-country official warning portal table below (`MN-4`); silently omitted if country is unknown/unmapped. | Opens the viewed city's national agency warning page in system browser (`↗`). Never uses `deviceRegion` to pick the agency. |
| Unintegrated regional menus *(radar tiles, DWD subregions, AQHI maps, fire danger, estuary tide tables, etc.)* | **Omitted (`Silent Omission`)** | Do not display disabled, empty, or "coming soon" menu items until verified feeds exist on server1. |

### 4.2 Verified Official Warning Portal Table (External Link Fallback & Banner Citation)

Matches verified authorities in [official-warnings.md](../docs/reference/regional-weather/official-warnings.md):

| Country | Authority | Official Warning Portal URL (opened externally `↗`) | In-App Banner Feed (`74b7ae419`) |
| --- | --- | --- | --- |
| `KR` | KMA | `https://www.weather.go.kr/w/weather/warning.do` | **Wired** (`KMA special`) |
| `JP` | JMA | `https://www.jma.go.jp/bosai/warning/` | Pending server1 integration |
| `US` | NWS | `https://www.weather.gov/alerts` | Pending server1 integration |
| `DE` | DWD / MeteoAlarm | `https://www.wettergefahren.de/` | Pending server1 integration |
| `GB` | Met Office | `https://www.metoffice.gov.uk/weather/warnings-and-advice/uk-warnings` | Pending server1 integration |
| `CA` | ECCC | `https://weather.gc.ca/warnings/index_e.html` | Pending server1 integration |
| `AU` | BoM | `https://www.bom.gov.au/australia/warnings/` | Pending server1 integration |
| `FR` | Météo-France | `https://vigilance.meteofrance.fr/fr` | **Wired** (`#3083`, gated by server flag) |
| `BR` | INMET | `https://alertas2.inmet.gov.br/` | Pending server1 integration |
| `ES` | AEMET | `https://www.aemet.es/en/eltiempo/prediccion/avisos` | **Wired** (`#3107`, gated by server flag) |
| `MX` | SMN / CONAGUA | `https://smn.conagua.gob.mx/es/observando-el-tiempo/avisos-meteorologicos` | Pending server1 integration |
| `CH` | MeteoSwiss | `https://www.meteoswiss.admin.ch/home.html?tab=alarm` | Pending server1 integration |
| `AT` | GeoSphere Austria | `https://warnungen.zamg.at/` | Pending server1 integration |
| `BE` | KMI / IRM | `https://www.meteo.be/en/weather/warnings/weather-warnings` | Pending server1 integration |
| `IE` | Met Éireann | `https://www.met.ie/warnings` | Pending server1 integration |
| `NZ` | MetService | `https://www.metservice.com/warnings/home` | Pending server1 integration |
| `PT` | IPMA | `https://www.ipma.pt/en/otempo/prev-sam/` | Pending server1 integration |
| `AR` | SMN Argentina | `https://www.smn.gob.ar/alertas` | Pending server1 integration |
| `CL` | DMC / MeteoChile | `https://www.meteochile.gob.cl/PortalDMC-web/index.xhtml` | Pending server1 integration |
| `CO` | IDEAM | `https://www.ideam.gov.co/` | Pending server1 integration |
| `UY` | INUMET | `https://www.inumet.gub.uy/tiempo/advertencias-meteorologicas` | Pending server1 integration |

*(If any portal URL moves or returns persistent HTTP errors during implementation verification, confirm the canonical replacement in [official-warnings.md](../docs/reference/regional-weather/official-warnings.md).)*

### 4.3 Top Contextual Official Warning Banner

On Hourly and Daily screens across all 3 platforms, evaluate warnings for the **viewed location** (strictly separated from `deviceRegion`):
1. **Overseas / `CoordinateWarnings` path (`packages/weather-core/src/warnings.ts:warningsAt`, `TWData/CoordinateWarnings.swift`, `core-data/CoordinateWarnings.kt`):**
   - Fetch `/weather/v000903/coord/{lat},{lon}/warnings` independently of weather snapshots using exact coordinates (`place.warningLocation ?? place`) and UI language. Discard late responses if the viewed place changed before completion.
   - Re-evaluate `warningsAt(response, now)` at render and foreground resume (so expired warnings drop immediately after device suspend).
   - Render the **Top Contextual Warning Banner** if and only if at least one active warning survives (`issuer` in `sources` with `state == "current"` and `now < freshUntil`, and `effectiveAt <= now < min(expiresAt, endsAt)`).
2. **KR KMA path:** Existing `current.special` warning display in KR stays intact and renders in the equivalent top banner slot.
3. **Banner anatomy and detail sheet:**
   - Banner displays severity color cue (preserving issuer vocabulary, never overwriting national levels such as ECCC Yellow/Orange/Red or Météo-France Green/Yellow/Orange/Red), `event` / `headline`, `issuerLabel`, and formatted local validity window (`effectiveAt`–`min(expiresAt, endsAt)` in viewed `timeZoneId` or issuer zone).
   - Tapping the banner opens an in-app **Warning Detail Sheet** rendering plain-text `headline`, `description`, `instruction` (never raw HTML), exact scope/validity, and an optional external official `sourceUrl (↗)` link (restricted to `http:`/`https:` allowed issuer URLs).
   - **Calm / Unsupported / Unavailable / Offline:** If `warnings` is empty, `state` is `unsupported` or `unavailable`, response is missing/404 (rollout flag off), or viewing an offline weather snapshot, **omit the warning banner silently** (never display a false "no warnings" assurance from offline or unavailable data).

| ID | Scenario | Expected Result |
| --- | --- | --- |
| `MN-1` | `deviceRegion == "KR"` native/Web side menu | Shows `specialWeather, nationalWeather, nationalAir`, universal `nullschoolWind`, settings/about/privacy |
| `MN-2` | `deviceRegion == "US"` (or `null`) native/Web side menu while viewing `Paris (48.8566, 2.3522)` | Omits `specialWeather, nationalWeather, nationalAir`; shows `officialWarningsLink (↗)` pointing to Météo-France and `nullschoolWind (↗)` centered on `2.35,48.86` |
| `MN-3` | `nullschoolWind` tapped with no saved/selected place | Opens `https://earth.nullschool.net/` without crash |
| `MN-4` | Viewed city switches from `Tokyo` to `Madrid` on same device | `officialWarningsLink` updates from JMA to AEMET; `nullschoolWind` center updates to Madrid coordinates |
| `MN-5` | Active `CoordinateWarnings` (`state: "current"`, `effectiveAt <= now < min(expiresAt, endsAt)`) for `Paris` or `Madrid` | Top contextual warning banner renders above Hourly/Daily forecast; tap opens in-app Warning Detail Sheet with text + `sourceUrl (↗)` |
| `MN-6` | Warning expires (`now >= min(expiresAt, endsAt)` or `now >= freshUntil`) after device sleep or route return | Banner disappears immediately upon re-evaluation without waiting for a network refetch |
| `MN-7` | Server `/warnings` returns 404 (flag off), `state: "unsupported"`, `state: "unavailable"`, or client is offline | Banner silently omitted; no false "All clear / No warnings" claim; no "Coming soon" menu row |
| `MN-8` | Late `/warnings` response arrives after user switches viewed city from `Madrid` to `London` | Stale Madrid response discarded; London shows no Madrid warning banner |

---

## 5. Dynamic Hourly and Daily Forecast Surfacing (`FC-1`..`FC-10`)

### 5.1 Country Priority Profiles (Viewed City Country → Priority Rank)

Calendar-month `1..12` branching is prohibited. The **viewed city's country** selects the priority rank list used exclusively for tie-breaking when multiple objective thresholds fire simultaneously; international/unmapped cities use `DEFAULT`:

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

#### Tier 1 — Top Contextual Strip (`max = 2` items above Hourly/Daily chart; `0` items on calm days)
1. **Slot 1 (reserved when active):** Active Official Warning Banner (`MN-5` or KR KMA special). When Slot 1 is present, at most **1** additional threshold chip may appear below it. When no warning is active, at most **2** threshold chips appear.
2. **Objective Threshold Triggers** (evaluated over current/next-24h window from existing normalized weather/detail/air/pollen responses; units compared in canonical SI values before formatting into user display units):
   - `aqi`: `AirKorea grade >= 3` (KR / `airkorea`), OR `US EPA AQI >= 101` (USG+), OR `OWM/EAQI >= 4`, OR `CoordinateAirForecast` next-12h peak `indexes.uaqi` equivalent unhealthy / `owm >= 4`. Tapping navigates to `Air` tab (`KR`) or opens in-place Air Detail Sheet (`non-KR`).
   - `wbgt_heat`: `wbgtC >= 25.0` in `hourlyDetails` (next 24h max). Displays peak `wbgtC` & risk tier.
   - `heat_feels`: `|feelsLikeC - tempC| >= 3.0` (`5.4°F`) at current or next-12h peak. Displays current/peak feels-like in user's `temperatureUnit`.
   - `uv`: `uvIndex >= 6` (current or today's `hourlyDetails` / `daily` max), OR for `AU`/`NZ`/`CL` specifically any daytime contiguous window with `uvIndex >= 3` (renders sun-protection window e.g. `UV ≥ 3 · 10:00–16:00`).
   - `wind_gust`: `windGustMps >= 10.8` in `hourlyDetails` (or fallback `wind >= 10.8` m/s when `windGustMps` absent) over next 24h. Displays peak gust in user's `windSpeedUnit`.
   - `pollen`: Valid unexpired `CoordinatePollenForecast` (today's `dateLocal` for `cams_europe` or matched `dateUtc` for `google`) with max species `concentration >= 10` (`grains/m³`, `cams_europe`), OR `index >= 3` (`google`), OR KMA `grade >= 2`.
   - `night_heat`: `daily` today/tonight `low >= 20.0°C` (`68°F`) for countries whose priority list includes `night_heat`.

#### Tier 2 — Inline Hourly Metric Switcher (Segmented Pills above Hourly Chart/Strip)
Keep the default Hourly chart/list unobscured (`Weather`: time, icon, temp, precip `%` and `mm`/`in` when present). Render optional inline switcher pills immediately above the hourly view **only for dimensions that have valid data in the viewed city's payload**:
- `Weather` *(always shown, default)*: existing temperature chart + precipitation probability & amount.
- `Wind & Gusts` *(shown when hourly `wind` or `hourlyDetails[].windGustMps` or `windDegrees` exists)*: sustained wind speed, peak `windGustMps` (distinctly labeled from sustained wind), and directional arrow (`windDegrees`).
- `Feels · UV · Humidity` *(shown when `feelsLike`, `humidity`, `uvIndex`, or `wbgtC` exists)*: apparent temperature curve/row, relative humidity, `uvIndex`, and `wbgtC` (only when `hourlyDetails[].wbgtC` is supplied).
- `Air & Pollen` *(shown when `air[]`, `CoordinateAirForecast` rows, or `CoordinatePollenForecast` / KMA pollen exists)*: hourly `AQI` / `PM2.5` / `O3` trend and today's valid pollen summary.

*Interaction invariant:* Switching pills updates the hourly display in place without triggering new network requests or altering the selected city/tab, and resets to `Weather` cleanly if the user switches to a city whose payload lacks that pill.

#### Tier 3 — Daily Forecast Surface Enhancements
- Render **diurnal temperature range bar** per day row (visually highlighting large day-night spreads and `low >= 20°C` tropical-night lows when applicable).
- Show daily precipitation **probability (%) and forecast amount (`mm`/`in`)** side by side when available (avoiding single-icon rain pessimism).
- Show conditional per-day micro-badges only when supported and triggered:
  - Daily max `UV >= 6` badge
  - Active official warning dot on dates intersecting `CoordinateWarnings` validity window (`effectiveAt`–`min(expiresAt, endsAt)`)
  - Valid daily pollen indicator (`PL-1`..`PL-3`, omitted on non-matching/empty days)

| ID | Condition / Action | Expected Result |
| --- | --- | --- |
| `FC-1` | Calm mild city (`no warnings`, `AQI good`, `|feels - temp| < 3°C`, `UV < 6`, `gust < 10.8 m/s`, `no elevated pollen`) | Tier 1 contextual strip renders **0 items**; Hourly opens directly into default `Weather` view without clutter |
| `FC-2` | Same device views `Seoul` (`KR`), `Tokyo` (`JP`), and `Paris` (`FR`) with 3 triggers firing simultaneously (`aqi`, `wbgt_heat`, `night_heat`) | Tie-breaker ranks chips strictly by **viewed city's** country priority (`KR` favors `aqi`; `JP` favors `wbgt_heat`; `FR` favors `night_heat`), capped at `<= 2` items in Tier 1 |
| `FC-3` | `Tokyo` has `hourlyDetails[].wbgtC = 27.5` and `uvIndex = 7`, `Madrid` has `uvIndex = 8`, `KMA` city lacks `hourlyDetails` | Tier 2 pills render only backed tabs (`Feels · UV · Humidity` shows `WBGT` for Tokyo, omits `WBGT` for Madrid, omits `Wind & Gusts` gust line when `windGustMps` absent) |
| `FC-4` | `Sydney` or `Auckland` daytime `uvIndex >= 3` (e.g. `10:00–16:00`) | Tier 1 shows UV sun-protection time window chip (`UV ≥ 3`) when UV is active/upcoming in today's window |
| `FC-5` | `Phoenix` or `Minneapolis` with `|feelsLikeC - tempC| >= 3.0°C` | Tier 1 elevates Feels-Like divergence chip in user's `temperatureUnit` |
| `FC-6` | User toggles Hourly pill `Weather → Wind & Gusts → Feels · UV · Humidity` | Renders gusts distinctly from sustained wind in user's `windSpeedUnit` with 0 extra network calls; switching to a city without `hourlyDetails` safely resets pill to `Weather` |
| `FC-7` | Daily rows with `low >= 20°C` or large diurnal span (e.g., `Santiago` 3°C–22°C, `Paris` 21°C low) + precip `mm` | Range bar scales accurately across the 7–10 day min/max envelope; precip `%` and `mm`/`in` appear together without raw `"null"` |
| `FC-8` | Zero calendar-month hardcoding check | Threshold chips trigger identically in an unseasonable winter heatwave or spring frost based solely on data values, never `new Date().getMonth()` |
| `FC-9` | All 3 surfaces (WebApp, iOS, Android) consume identical normalized weather/detail/air/pollen inputs | Parity fixture yields identical Tier 1 selected trigger keys (in order) and available Tier 2 pill IDs across TS, Swift, and Kotlin domain modules |
| `FC-10` | VoiceOver / TalkBack / Keyboard focus across Tier 1 chips and Tier 2 pills | Minimum `44x44` pt / `48x48` dp touch targets, semantic tab/selected state on pills, accessible label describing metric & unit |

---

## 6. Pollen, Air Quality, and Data Provenance Integrity (`PL-1`..`PL-6`)

1. **`cams_europe` (`AT, BE, CH, DE, ES, FR, GB, IE, PT`, PR `#3305`):**
   - Display `dateLocal` formatted as local calendar day (including DST `23–25h` indicator only in metadata/detail if useful, never shifting day), species labels, daily max `concentration` with explicit `grains/m³` unit and `daily-max` basis, `referenceTime`, and `attribution` (`CC BY 4.0`).
   - **Hard invariant:** Never map or convert `grains/m³` concentrations into fabricated `0..5` or KMA `0..3` risk grades.
2. **`google` (`AR, AU, BR, CA, CL, JP, KR, MX, NZ, US` when `POLLEN_MONTHLY_REQUEST_CAP > 0`):**
   - Display species `index` (`0..5`), `inSeason` when present, `attribution` (Google Maps), and explicitly label dates as **`UTC date (dateUtc)`** until `#3304` delivers local civil-day commercial coverage.
3. **`KMA` domestic pollen (`KR` `pollenOak`, `pollenPine`, `pollenWeeds`):**
   - Preserve existing `0..3` grade rendering and popups.
4. **Silent omission on missing/expired/unsupported pollen (`PL-4`):**
   - If `coordinatePollenForecastAvailable` is absent/false, payload fails normalization or `retrievedAt >= 24h` old, or country lacks coverage (`CO`, `UY`), silently omit pollen cards, Tier 1 pollen chips, and pollen rows — **never display `0`, `"Low"`, or `"None"`**.
5. **Observed vs. Forecast separation (`PL-5`):**
   - Air quality details (`Air` tab and non-KR Air Detail Sheet) clearly separate **Observed** (`station.name`, `observedAt`, standard name e.g. `AirKorea` / `US EPA` / `OWM`) from **Forecast** (`CoordinateAirForecast` rows with `at` timestamp and `source` attribution).
   - Precipitation retains `precipitationBasis` (`observed`, `partial`, `approx`, `forecast`) and never sums past observed amounts with future forecast amounts.
6. **Palette separation (`PL-6`):**
   - Official weather warning banners use hazard severity styling distinct from pollen concentration/index badges so users never confuse an official meteorological warning with a seasonal pollen reading.

| ID | Input / State | Expected Provenance Behavior |
| --- | --- | --- |
| `PL-1` | `cams_europe` response for Berlin (`dateLocal: "2026-04-15"`, `BIRCH: 142.5 grains/m3`, `CC BY 4.0`) | Renders `dateLocal`, `142.5 grains/m³` (never converted to `0..5`), `daily-max` / `referenceTime`, and CAMS/Open-Meteo attribution |
| `PL-2` | `google` response for Tokyo (`dateUtc: "2026-03-10"`, `JAPANESE_CEDAR index: 4`, `inSeason: true`) | Renders `0..5` index + species + Google attribution + explicit `(UTC)` date indicator |
| `PL-3` | `KR` KMA weather with `pollenPine = 2`, `pollenOak = 0` | Retains KMA `0..3` scale & popup without alteration |
| `PL-4` | Bogotá (`CO`), Montevideo (`UY`), disabled server flag (`404`), or stale payload (`age >= 24h`) | All pollen UI omitted silently; zero fabricated `"0"` or `"Low"` badges |
| `PL-5` | Overseas city with no `air[]` station (`w.air = []`) but valid `CoordinateAirForecast` (`source: "openweather"`) | In-place Air Detail Sheet / Air view marks hourly values explicitly as **Forecast** (`OpenWeather`) with `attribution`, never disguised as live ground-station observations |
| `PL-6` | Simultaneous active AEMET warning (`Madrid`) and `cams_europe` pollen (`Madrid`) | Warning banner and pollen badge use visually distinct container/color tokens and separate agency vs. pollen attribution |

---

## 7. User Scenarios (`SC-1`..`SC-8`)

| ID | User | Goal | Prerequisites | Steps | Expected | Failure / Edge Path | Spec IDs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `SC-1` | Korean user (`ko-KR`) | Use familiar KR weather & air experience | `deviceRegion = "KR"`, saved `Seoul` | Launch app, inspect bottom tabs, open side menu, tap `Air` | 4 bottom tabs (`Locations, Hourly, Daily, Air`), KR nationwide menus + Seoul-centered Wind Map (`↗`) | Viewing `Tokyo` on `ko-KR`: keeps 4 tabs, shows Tokyo weather/air or unavailable notice | `RG-1, TB-1, TB-6, MN-1` |
| `SC-2` | US/JP/EU user (`en-US`, `ja`, `de-AT`) | Check forecast without dead `Air` tab | `deviceRegion != "KR"` (including bare `"ja"` → `null`, `"de-AT"` → `"AT"`), persisted `startupPage = "3"` | Cold launch, open Settings → Startup Page, open side menu | Opens onto `Hourly` (3 tabs only; WebApp `hourly\|daily\|overview`); `Air` omitted from Startup options; `de-AT` uses Austrian units not `DE` fallback | Direct `/air/<place>` URL on non-KR WebApp redirects cleanly to `/weather/<place>/hourly` with zero `air` `AdSlot` | `RG-2, RG-5, TB-2, TB-3, TB-4` |
| `SC-3` | Traveler viewing `Paris` or `Madrid` | Check active official weather warnings | Server `/warnings` returns active `FR` Vigilance or `ES` AEMET CAP (`state: "current"`) | Open `Paris` Hourly view, tap top warning banner, wait past `expiresAt` | Top banner renders `event`, `issuerLabel`, local validity; tap opens Warning Detail Sheet with text & `sourceUrl (↗)` | Switching quickly to `London` discards late `Madrid` response; passing `expiresAt` removes banner immediately | `MN-5, MN-6, MN-7, MN-8` |
| `SC-4` | User in unintegrated warning country (`Tokyo`, `Chicago`, `Buenos Aires`) | Reach official agency warnings & local wind map | Server `/warnings` returns 404 or `unsupported` | Open Hourly view, open side menu, tap `Official Warnings (↗)` and `Wind Map (↗)` | No false banner or empty menu; `Official Warnings (↗)` opens JMA/NWS/SMN AR; `Wind Map (↗)` opens centered on viewed city coordinates | No saved city selected: `Wind Map (↗)` opens root `earth.nullschool.net`; unknown country omits agency link | `MN-2, MN-3, MN-4, MN-7` |
| `SC-5` | Commuter in `Berlin` or `Tokyo` during hazard season | Spot high pollen, WBGT, or gusts fast | `Berlin` has `cams_europe` `BIRCH = 85 grains/m³`; `Tokyo` has `wbgtC = 28°C` & `uvIndex = 8` | Open Hourly view, switch Tier 2 pills (`Weather` → `Feels · UV · Humidity` → `Wind & Gusts`) | Tier 1 promotes top `<= 2` country-prioritized chips; Tier 2 shows `grains/m³` (never 0–5), `WBGT`, gusts in user units | Calm off-season day: Tier 1 shows 0 items; `Wind & Gusts` pill hides gusts if `windGustMps` absent | `FC-1, FC-2, FC-3, FC-6, FC-8, PL-1, PL-4` |
| `SC-6` | Non-KR user with poor AQI (`Mexico City` / `Santiago`) | Inspect pollutants without 4th tab | `deviceRegion = "MX"` (3 tabs), elevated EPA AQI `135` | See Tier 1 AQI chip on Hourly, tap chip | Opens in-place Air Detail Sheet with station/forecast separation & attribution; closing returns to Hourly | Missing station (`w.air = []`) + valid `CoordinateAirForecast`: shows forecast attribution clearly; both absent omits chip | `TB-7, TB-8, FC-2, PL-5` |
| `SC-7` | User in `Sydney`, `Auckland`, or `Santiago` | Read UV window & diurnal range | `Sydney` daytime `uvIndex >= 3`; `Santiago` `3°C–22°C` + `mm` rain | Open Hourly & Daily views | Tier 1 shows `UV >= 3` time window; Daily shows diurnal range bar + precip `%` & `mm` together | Nighttime hours (`uvIndex < 3` all remaining hours): omits UV window chip | `FC-4, FC-7` |
| `SC-8` | Accessibility / multi-form-factor user | Navigate 3-tab shell & inline pills | Android TalkBack / iOS VoiceOver / large font / foldable width / landscape | Navigate bottom tabs, banner, Tier 1 chips, Tier 2 pills | `>= 48x48` dp/pt targets, clean wrapping, semantic tab selection, `#3246` fixed banner strip & `#3280` safe area preserved | — | `TB-5, FC-10` |

---

## 8. Verification Approach

- **Cross-Platform Domain Parity (PR-1):** Shared JSON golden fixture matrix tested identically by `vitest` (`packages/weather-core`), `swift test` (`TWDomainTests`), and Gradle JVM tests (`core-domain`) covering every `RG-*`, `TB-1..3`, `MN-1..4`, `FC-1..9`, and `PL-1..4` case.
- **WebApp (PR-2):** `npm run typecheck`, `npm test` (`vitest`), `npm run test:e2e` (Playwright), and `npm run test:e2e:ads` verifying `#3277` clean-address + AdSense eligibility under non-KR `/air` redirects (`TB-4`), plus axe accessibility checks (`FC-10`).
- **Native Android & iOS (PR-3, PR-4):** Platform unit/UI tests (Compose test rules / Robolectric on Android; Swift Testing / XCTest + Simulator layout checks on iOS) covering 3-tab vs 4-tab `#3246` floating menu geometry, `#3280` foldable safe areas, warning banner expiry/discard, Tier 1/2/3 rendering, and inline Air Detail Sheet (`TB-5, TB-7, SC-1..SC-8`).

## 9. Open Dependencies and Assumptions

1. **Server1 feature flags (`CAMS_EUROPE_POLLEN_ENABLED`, `METEOFRANCE_VIGILANCE_ENABLED`, `AEMET_WARNINGS_ENABLED`, `POLLEN_MONTHLY_REQUEST_CAP`):** Currently default `false` in `server/.env.example`; client UI assumes silent omission until enabled per operations rollout.
2. **Non-EU civil-day pollen (`#3304`):** Until resolved, non-EU Google Pollen retains `dateUtc` explicit labeling when enabled (`PL-2`).
3. **7-language catalog sweep (`#2613` / `#2612` / `flimsy-elk`):** New UI strings added here (Tier 1/2 labels, Air Detail Sheet, Warning Detail Sheet, `officialWarningsLink`) must first pass in `en` and `ko` catalogs (with safe fallback to `en`) and merge cleanly with the 7-language catalog rollout.
4. **Foldable safe-area work (`#3280`):** Open PRs `#3303`/`#3306` touch iOS/Android safe-area columns; Tier 1 banners, Tier 2 horizontal pills, and the 3-tab floating menu must fit within those safe-area columns.
