# Plan: Country-based menus, 4th page, and regional forecast surfacing (#2613)

Consumes [#2613](https://github.com/WizardFactory/TodayWeather/issues/2613), [intent](../intent/issue-2613-regional-ux.md), [spec](../specs/issue-2613-regional-ux.md), and the [regional-ux-2613 architecture diagram](../docs/architecture/diagrams/regional-ux-2613.html) ([source](../docs/architecture/diagrams/regional-ux-2613.json)). Planned against `origin/master` at `74b7ae4191d92a10f5d6c1c3b374a37818342d3f` (2026-12-04).

---

## 1. Repository Facts Shaping This Plan

- **Supplemental backend & client decoders already on `master`:**
  - `packages/weather-core/src/index.ts`, `ios/Core/Sources/TWModel/Models.swift`, and `android/core-domain/.../WeatherConverter.kt` already carry Visual Crossing `HourlyDetails` (`#3077`), `CoordinateAirForecast` (`#3082`), and `CoordinatePollenForecast` (`google` + `cams_europe`, `#3082`/`#3305`).
  - `packages/weather-core/src/warnings.ts`, `ios/Core/Sources/TWData/CoordinateWarnings.swift`, and `android/core-data/.../CoordinateWarnings.kt` already decode `/weather/v000903/coord/{lat},{lon}/warnings` and enforce `freshUntil` / `expiresAt` / `endsAt` expiry (`#3083`, `#3107`).
  - **Server1 rollout flags vs. numeric cap (`server/.env.example`):** Boolean feature flags (`CAMS_EUROPE_POLLEN_ENABLED=false`, `METEOFRANCE_VIGILANCE_ENABLED=false`, `AEMET_WARNINGS_ENABLED=false`) default to `false` and the Google Pollen cap (`POLLEN_MONTHLY_REQUEST_CAP=0`) defaults to integer `0`, so client UI must silently omit disabled/absent coordinate feeds without failing normal weather.
- **Native bottom layout invariants (`#3246`):**
  - iOS (`ios/TodayWeather/Shell/BottomAreaView.swift`, `ShellView.swift`) and Android (`android/app/src/main/java/net/wizardfactory/todayweather/ui/shell/Shell.kt`) implement the floating rounded menu + fixed/floating banner strip above it (`BottomArea`). Changing from 4 tabs (`KR`) to 3 tabs (`non-KR`) must preserve `BottomArea` height calculations, `48x48` minimum touch targets, high-contrast outlines, keyboard inset ownership, and foldable safe-area columns (`#3280`).
- **WebApp AdSense & clean addresses (`#3277`):**
  - `web/src/addresses.ts` (`readCleanAddress`) and `web/src/ads/eligibility.ts` (`slotAddress`, `adPlacement`) attach the `air` AdSense slot strictly on clean `/air/<place>` routes when air detail renders. Redirecting non-KR `/air/:segment` to `/weather/:segment/hourly` (`replace: true`) keeps clean-address invariants intact and avoids empty `air` ad slots.
- **iOS region-detection bug (`ios/TodayWeather/Shell/AppLaunch.swift:441`):**
  - `ShellLocale.init` currently derives `region` from `AppLanguage.webLanguages(preferredLanguages)` (which rewrites tags such as `de-AT → de-DE` and strips `ja-JP` region), and both `AppLanguage.region` on iOS and Android fall back to `"KR"` when no region subtag exists. Fixing both domain functions and removing the pre-WebKit tag rewrite in `ShellLocale` is a prerequisite before UI work.
- **CI tiering ([ci-tiers.md](../docs/development/ci-tiers.md)):**
  - PR CI stays hermetic (Vitest, Playwright offline/stubbed, `swift test`, Android Gradle JVM + Robolectric); iOS Simulator UI tests and Android device/emulator verification run on release/targeted CI.
- **Exclusions:** Legacy Cordova (`client/`), 7-language string catalog & Chinese removal (`flimsy-elk` / `#2612`), non-EU commercial civil-day pollen (`#3304`), production server1 flag flips, and store territory expansion / localized App Store screenshots.

---

## 2. PR Map and Vertical Slices

Every PR targets `master`. Rebase/merge updated `master` before pushing so PR checks inspect only each PR's owned files.

| PR | Task ID | Purpose | Depends on | Base | Owned Write Scope |
| --- | --- | --- | --- | --- | --- |
| **PR-0** | `RX-0` | Intent, spec, plan & Archify diagram | — | `master` | `intent/issue-2613-regional-ux.md`, `specs/issue-2613-regional-ux.md`, `plans/issue-2613-regional-ux.md`, `docs/architecture/diagrams/regional-ux-2613.{json,html}`, `docs/architecture/diagrams/.gitignore`, `docs/architecture/README.md` |
| **PR-1** | `RX-1` | Pure cross-platform domain rules & parity fixture | `RX-0` | `master` | `specs/regional-ux-2613.golden.json`, `packages/weather-core/src/` + tests, `ios/Core/Sources/TWDomain/` (`Shell.swift`, `AppLanguage.swift`, `Handoffs.swift`, `SettingLists.swift`, new `RegionalProfile.swift`) + `TWDomainTests`, `ios/TodayWeather/Shell/AppLaunch.swift` (`ShellLocale` additive `deviceRegion: String?` pre-WebKit field alongside existing `region: String` wrapper), `android/core-domain/` (`Shell.kt`, `AppLanguage.kt`, `SettingLists.kt`, new `RegionalProfile.kt`) + `core-domain` tests, `android/app/src/main/java/net/wizardfactory/todayweather/AppLocale.kt` (additive `deviceRegion(): String?` alongside `region(): String` wrapper) |
| **PR-2** | `RX-2` | WebApp regional shell, warning banner & 3-tier forecast UI | `RX-1` | `master` | `web/src/locale.ts`, `web/src/App.tsx`, `web/src/Weather.tsx`, `web/src/style.css`, `web/src/i18n/*`, `web/test/*`, `web/e2e/*` |
| **PR-3** | `RX-3` | Native Android 3/4-tab menu, warning banner, 3-tier forecast & air sheet | `RX-1` | `master` | `android/app/src/main/java/net/wizardfactory/todayweather/MainActivity.kt`, `AppLocale.kt` (retires legacy `region()` wrapper), `android/core-domain/` (retires `AppLanguage.region`, nullable `NationPages.title`, updates `ShellLogicTest.kt`), `ui/shell/Shell.kt`, `ui/nation/`, `ui/settings/`, `ui/forecast/`, `android/app/src/main/res/values*/`, `android/app/src/test/`, `android/app/src/androidTest/` (migrates callers to nullable `AppLocale.deviceRegion()` and updates `SettingsHandoffTest`) |
| **PR-4** | `RX-4` | Native iOS 3/4-tab menu, warning banner, 3-tier forecast & air sheet | `RX-1` | `master` | `ios/TodayWeather/Shell/` (migrates callers to nullable `locale.deviceRegion` and retires `ShellLocale.region` wrapper in `AppLaunch.swift`), `ios/Core/Sources/TWDomain/` (retires `AppLanguage.region`, nullable `NationPages.title`) + `ios/Core/Tests/TWDomainTests/` (`AppLanguageTests.swift`), `ios/Core/Sources/TWData/NationSource.swift` (optional `region: String?`), `ios/TodayWeather/Nation/`, `ios/TodayWeather/Settings/`, `ios/TodayWeather/Weather/`, `ios/Core/Sources/TWResources/`, `ios/TodayWeatherTests/` (migrates `ShellTests`), `ios/TodayWeatherUITests/` |
| **PR-5** | `RX-5` | Architecture docs sync, screenshot manuals & artifact gate | `RX-2, RX-3, RX-4` | `master` | `docs/architecture/mobile-api.md`, `docs/architecture/service-overview.md`, `docs/user/` (editable manuals + screenshots + PDFs + `en`/`ko` new-string handoff checklist doc), `docs/architecture/diagrams/` updates if needed |

---

## 3. Shared Owners and Ready Frontier

- **Single owners of shared contracts:**
  - Shared parity fixture (`specs/regional-ux-2613.golden.json`) & `packages/weather-core`: owned by **`RX-1`**. Downstream UI PRs (`RX-2`, `RX-3`, `RX-4`) consume `RX-1` without modifying threshold constants or priority lists independently.
  - Platform UI strings (`web/src/i18n/`, `TWResources`, `res/values*/`) for new labels added in `RX-2..RX-4`: authored in English and Korean by each platform PR. **`RX-5`** audits and documents the new string key inventory as a docs-only handoff checklist (zero code/catalog edits in `RX-5`) for the separate 7-language sweep (`#2613` / `#2612`).
- **Ready frontier after `RX-0`:** `RX-1`.
- **Parallel frontier after `RX-1`:** `RX-2`, `RX-3`, and `RX-4` can run in parallel once the standalone `RX-1` candidate passes PR CI and the exact-candidate checks below and merges to `master`.

---

## 4. Detailed Task Breakdown

### `RX-0` · Contract, Plan & Architecture Diagram (docs PR)
- **Outcome:** Canonical intent, behavior spec with numbered case IDs (`RG-*`, `TB-*`, `MN-*`, `FC-*`, `PL-*`, `SC-*`), PR delivery plan, and validated Archify architecture diagram (`regional-ux-2613`).
- **Inputs:** `#2613`, `74b7ae419` code inspection, 21-market Top 10 UX benchmark.
- **Checks:** Relative markdown link validation across `intent/`, `specs/`, `plans/`; Archify `finalize` (`validate`, `deliver`, `check`, `browser-check`, `visual-check`); `python3 scripts/check-artifact-policy.py`.
- **Allowed actions:** Local docs & Archify diagram authoring only; no production code edits.

### `RX-1` · Cross-Platform Region Policy & Forecast Profile Core
- **Outcome:** Pure, identically tested domain logic across TypeScript (`packages/weather-core`), Swift (`TWDomain`), and Kotlin (`core-domain`), covering:
  - `detectRegion(tags)` matching `RG-1`..`RG-6` (21 `MANAGED_REGIONS`, first-matching-region-wins then `null` international default, never `"KR"` fallback; iOS `ShellLocale.deviceRegion: String?` resolves before `AppLanguage.webLanguage` with no `Locale.current.region` fallback). Retain existing non-null `AppLanguage.region` / `ShellLocale.region` / `AppLocale.region()` compatibility wrappers in `RX-1` so unmodified app callers (`MainActivity.kt:657,736`, `Shell.kt:161`, `NationScreens.kt:126`, `NationScreens.swift:100-149`, `NationSource.swift:39`, `SettingsPages.swift:63`, `ShellModel.swift:95`) compile without `RX-3`/`RX-4`; `RX-3` and `RX-4` migrate those callers to `deviceRegion: String?` and retire the wrappers.
  - `ShellCapabilities(region)` (`hasAirTab`, `visibleTabs`, `visibleMenuRows`, `startupOptions`, `resolveStartupTab(stored, region)` implementing `TB-1`..`TB-3`).
  - `nullschoolUrl(lat, lon)` (viewed-city centered `orthographic={lon},{lat},3000` rounded `toFixed(2)` preserving sign, root fallback when `null`) and 21-country `officialWarningPortal(country)` (`MN-1`..`MN-4`).
  - `ViewedCityProfile` country allow-list/priority matrix + canonical SI Tier 1 threshold evaluator (`FC-1`, `FC-2`, `FC-4`, `FC-5`, `FC-8`, `FC-9`, including `indexes.uaqi <= 39`, sustained-wind fallback `windMps >= 10.8`, `JP` `wbgtC >= 25.0` boundary) + Tier 2 pill availability detector (`FC-3`) + pollen provenance/age validator (`PL-1`..`PL-4`).
- **Dependencies:** `RX-0`.
- **PR CI verification commands:**
  - Web/Core: `npm run typecheck && npm test`
  - iOS domain tests and app/test-target compilation from the repository root. Run `(cd ios/Core && swift test --filter TWDomainTests)` and `xcodebuild -project ios/TodayWeather.xcodeproj -scheme TodayWeather -destination "generic/platform=iOS Simulator" CODE_SIGNING_ALLOWED=NO build-for-testing`.
  - Android domain tests and app/test-target compilation. Run `cd android && ./gradlew :core-domain:test :app:assembleDebug :app:compileDebugUnitTestKotlin :app:compileDebugAndroidTestKotlin :baselineprofile:compileNonMinifiedReleaseKotlin`.
  - Run the shared golden cases against the pure domain rules, including `detectRegion`, `ShellCapabilities`, and `ViewedCityProfile`. Compile the app and test targets on the standalone `RX-1` candidate.
- **Exact-candidate compatibility checks ([release tier](../docs/development/ci-tiers.md)).** Run both existing suites from a clean checkout of the standalone `RX-1` candidate SHA before merging `RX-1`. Record the tested SHA and passing results to verify [spec §2.2, step 6](../specs/issue-2613-regional-ux.md#22-resolution-algorithm). `RX-3` and `RX-4` own the new app adapter tests and later edits to legacy fallback assertions.
  - iOS simulator. From the repository root, run `xcodebuild -project ios/TodayWeather.xcodeproj -scheme TodayWeather -destination "platform=iOS Simulator,name=iPhone 17,OS=26.5" -only-testing:TodayWeatherTests/HostedShellTests/ShellTests CODE_SIGNING_ALLOWED=NO test`. Confirm that `ShellTests` ran and passed in the test result.
  - Android emulator. Use a disposable API 33+ emulator without the Play Store. From `adb devices`, select an online `emulator-<port>` in state `device` and export it as `ANDROID_SERIAL` before the build and test. Stop if none is available. The [offline runner](../android/tools/emulator/run-settings-handoffs.sh) uses that serial and selects `SettingsHandoffTest`. Run from the repository root.

    ```sh
    (cd android && TW_SERVER_URL= TW_MAIL_TO=feedback@example.com ./gradlew :app:assembleDebug :app:assembleDebugAndroidTest) &&
      android/tools/emulator/run-settings-handoffs.sh "reports/verification/rx1-$(git rev-parse --short HEAD)/android-settings-handoffs"
    ```

    Confirm a passing run and a `nullschool.png` or `nullschool-no-browser.png` capture under `ko-KR/` to verify that the Korea-only case executed. The suite can skip that case for `en-US`.
- **Acceptance coverage:** `RG-1..RG-6`, `TB-1..TB-3`, `MN-1..MN-4`, `FC-1..FC-5`, `FC-8..FC-9`, `PL-1..PL-4`.

### `RX-2` · WebApp Regional UX (`web/`)
- **Outcome:**
  - `App.tsx`: gate sidebar `nav.air`, `nav.nationWeather`, `nav.nationAir`, KR `nav.warnings` to `deviceRegion === "KR"`; add universal viewed-city `nav.windMap (↗)` and non-KR `nav.officialWarnings (↗)` (plus forecast footer agency link on all devices including `KR` whenever `viewedLocation.country` is non-KR in §4.2 and **no active in-app warning banner** is currently displayed); redirect `/air/:segment` → `/weather/:segment/hourly` via the single `AD-9` helper preserving `from=link` (`TB-4`), resolve `/loc?...&view=air` and `/place/:publicId?view=air` to `hourly` preserving `from=link`, and filter `SettingsPage` startup `<select>` options (`TB-2`).
  - `Weather.tsx`: gate `air` tab in `view-tabs` to `deviceRegion === "KR"` (`TB-2`, `TB-8`); fetch and render `CoordinateWarnings` top contextual banner (`warningsAt`, live foreground expiry timer, stale-response discard on place switch, detail modal + `sourceUrl`, silent omission when offline/404/unsupported/expired, `MN-5..MN-8`); render Tier 1 top context strip (`<= 2` items), Tier 2 inline hourly metric pills (`Weather | Wind & Gusts | Feels · UV · Humidity | Air & Pollen`), Tier 3 daily range bar + precip `mm` + conditional badges, In-Place Air Detail Sheet for non-KR taps (`TB-7`, `PL-5`), and `cams_europe` (`dateLocal`, `grains/m³`, CC BY 4.0) vs `google` (`dateUtc`) vs KMA pollen UI (`PL-1..PL-6`).
- **Dependencies:** `RX-1`.
- **Verification commands:**
  - `npm run typecheck && npm test`
  - `npx playwright test --grep @candidate` (offline/stubbed E2E covering `SC-1..SC-8`, `TB-4`, `@axe-core/playwright` accessibility)
  - `npm run build:web:ads-fixture && npm run test:e2e:ads` (verify `#3277` `AD-3`/`AD-9`/`EL-4`/`EL-6` invariants: `/air/tokyo?from=link&pollutant=o3` and `/loc?...&view=air&from=link` preserve `from=link` and load zero `adsbygoogle.js` / `adsbygoogle.push` on source and destination; clean `/air/*` renders zero `air` ad requests)
- **Acceptance coverage:** `TB-1..TB-8`, `MN-1..MN-8`, `FC-1..FC-10`, `PL-1..PL-6`, `SC-1..SC-8`.

### `RX-3` · Native Android Regional UX (`android/`)
- **Outcome:**
  - Migrate callers from legacy `AppLocale.region()` to nullable `AppLocale.deviceRegion(): String?` across `MainActivity.kt`, `Shell.kt` (`ShellState`), `NationScreens.kt`, and `NationPages.kt`; retire the compatibility wrapper and update legacy `"KR"` fallback tests (`ShellLogicTest`, `SettingsHandoffTest`).
  - Add `android/app/src/test/java/net/wizardfactory/todayweather/AppLocaleTest.kt`. Set Android's default `LocaleList` in Robolectric and call `AppLocale.deviceRegion()` with no arguments to exercise the ordered raw tags from spec §2.2. Cover `de-AT → AT`, `en-KR → KR`, a missing region, and `["en-SG", "en-GB"] → null`.
  - `Shell.kt` (`TabMenu`, `MenuRow`, `SideMenu`), `MainActivity.kt`, `SettingsPages.kt`: switch bottom `TabMenu` between 4 tabs (`KR`) and 3 tabs (`non-KR`) preserving `#3246` fixed banner strip, `BottomArea` spacing, `48x48` dp targets, high-contrast outline, TalkBack tab semantics, and `#3280` safe-area layout; `StartupPage.tab` fallback on non-KR + Settings option filtering (`TB-1..TB-3`, `TB-5`); universal `NULLSCHOOL_WIND` centered on viewed place + `OFFICIAL_WARNINGS_LINK (↗)` (`MN-1..MN-4`).
  - `WeatherPage.kt` / `WeatherTab.kt`: top contextual warning banner (`CoordinateWarnings.current(clock())`, foreground resume + live deadline timer re-evaluation, discard stale async results, detail dialog/sheet, `MN-5..MN-8`); Tier 1 contextual strip (`<= 2` items), Tier 2 inline hourly metric pills, Tier 3 daily range bar + precip `mm` + badges (`FC-1..FC-10`); In-Place Air Detail Sheet for non-KR (`TB-7`, `PL-5`), forecast footer agency link on all devices (including `KR`) whenever `viewedLocation.country` is non-KR in §4.2 and **no active in-app warning banner** is displayed (`MN-4`, `SC-4`), and deep-link `WeatherView.AIR` landing fallback; `cams_europe` vs `google` vs KMA pollen provenance (`PL-1..PL-6`).
- **Dependencies:** `RX-1`.
- **Verification commands:**
  - PR CI: `cd android && ./gradlew assembleDebug test :baselineprofile:compileNonMinifiedReleaseKotlin`
  - Focused app adapter test from the repository root. Run `cd android && ./gradlew :app:testDebugUnitTest --tests net.wizardfactory.todayweather.AppLocaleTest`.
  - Release / Emulator CI (with `ANDROID_SERIAL` online emulator per `AGENTS.md`): `./gradlew :app:connectedDebugAndroidTest` covering `TabMenu` 3-tab vs 4-tab window-fit, TalkBack/high-contrast, `SettingsHandoffTest`, and forecast Tier 1/2 rendering.
- **Acceptance coverage:** `TB-1..TB-3`, `TB-5..TB-7`, `MN-1..MN-8`, `FC-1..FC-10`, `PL-1..PL-6`, `SC-1..SC-8`.

### `RX-4` · Native iOS Regional UX (`ios/`)
- **Outcome:**
  - Migrate callers from legacy `ShellLocale.region` to nullable `ShellLocale.deviceRegion: String?` across `ShellModel.swift`, `NationScreens.swift`, `TWData/NationSource.swift`, `SettingsPages.swift`; retire legacy `"KR"` compatibility wrapper and update `ShellTests.swift` / `AppLanguageTests.swift`.
  - Add `ios/TodayWeatherTests/ShellLocaleTests.swift` to the `TodayWeatherTests` target. Construct `ShellLocale(preferredLanguages:)` from raw tags and verify both `deviceRegion` and the separate `webLanguage` for `de-AT → AT / de-DE`, `ja-JP → JP / ja`, and `en-KR → KR / en-US`. Verify `deviceRegion` is `nil` for a missing region and for `["en-SG", "en-GB"]` (spec §2.2).
  - `BottomAreaView.swift` (`TabMenu`), `ShellView.swift`, `ShellModel.swift`, `SettingsScreens.swift`: switch `TabMenu` between 4 tabs (`KR`) and 3 tabs (`non-KR`) preserving `#3246` translucent floating menu + banner strip, `BannerStripGuard`, Dynamic Type, Increase Contrast pill outline, VoiceOver traits, `>= 48x48` pt `TabMenu` targets (`>= 44x44` pt inline chips/pills), and `#3280` safe-area columns; `StartupPage` read-time fallback and Settings filtering (`TB-1..TB-3`, `TB-5`); universal `nullschoolWind` centered on viewed place + `officialWarningsLink (↗)` (`MN-1..MN-4`).
  - `WeatherScreens.swift` / `WeatherPageView.swift`: top contextual warning banner (`CoordinateWarnings.current(at:)` re-evaluated on open, foreground resume, and live deadline timer, stale discard, detail sheet, `MN-5..MN-8`); Tier 1 contextual strip, Tier 2 inline hourly metric pills, Tier 3 daily range bar + precip `mm` + badges (`FC-1..FC-10`); In-Place Air Detail Sheet for non-KR (`TB-7`, `PL-5`), forecast footer agency link on all devices (including `KR`) whenever `viewedLocation.country` is non-KR in §4.2 and **no active in-app warning banner** is displayed (`MN-4`, `SC-4`); `cams_europe` vs `google` vs KMA pollen provenance (`PL-1..PL-6`).
- **Dependencies:** `RX-1`.
- **Verification commands:**
  - PR CI: `cd ios/Core && swift test` and `xcodebuild -project ios/TodayWeather.xcodeproj -scheme TodayWeather -destination "generic/platform=iOS Simulator" build`
  - Focused app adapter test from the repository root on the release CI simulator. Run `xcodebuild -project ios/TodayWeather.xcodeproj -scheme TodayWeather -destination "platform=iOS Simulator,name=iPhone 17,OS=26.5" -only-testing:TodayWeatherTests/ShellLocaleTests CODE_SIGNING_ALLOWED=NO test`.
  - Simulator CI: `xcodebuild -project ios/TodayWeather.xcodeproj -scheme TodayWeatherUITests -destination "platform=iOS Simulator,..." test` (covering 3-tab vs 4-tab small iPhone, landscape, large text, iPad/Duo safe areas, and `SC-1..SC-8`).
- **Acceptance coverage:** `TB-1..TB-3`, `TB-5..TB-7`, `MN-1..MN-8`, `FC-1..FC-10`, `PL-1..PL-6`, `SC-1..SC-8`.

### `RX-5` · Architecture Docs, User Manuals & Final Gate
- **Outcome:** Update [mobile-api.md](../docs/architecture/mobile-api.md) and [service-overview.md](../docs/architecture/service-overview.md) to reflect client consumption of `CoordinateWarnings`, `hourlyDetails`, `CoordinateAirForecast`, `CoordinatePollenForecast`, and KR-only `Air` 4th tab; update user manuals (`docs/user/`) via `screenshot-manual` with actual representative 3-tab (`en-US`, `ja-JP`, `fr-FR`, `es-ES`) and 4-tab (`ko-KR`) screenshots and visually verified PDFs; document the read-only inventory of new `en`/`ko` string keys in `docs/` as handoff input to the `flimsy-elk` / `#2612` 7-language sweep (no source code/catalog edits).
- **Dependencies:** `RX-2`, `RX-3`, `RX-4`.
- **Verification commands:** `python3 scripts/check-artifact-policy.py --staged` (and `--range`), markdown link validation, and `archify` checks if diagrams change.

---

## 5. Acceptance-to-Task Traceability

| Spec IDs | Domain Owner | WebApp Owner | Android Owner | iOS Owner |
| --- | --- | --- | --- | --- |
| `RG-1`..`RG-6` | `RX-1` | `RX-2` (`locale.ts`) | `RX-1` (`AppLocale.kt`) / `RX-3` | `RX-1` (`AppLaunch.swift`) / `RX-4` |
| `TB-1`..`TB-3` | `RX-1` | `RX-2` | `RX-3` | `RX-4` |
| `TB-4`, `TB-8` | — | `RX-2` | — | — |
| `TB-5`..`TB-7` | — | `RX-2` | `RX-3` | `RX-4` |
| `MN-1`..`MN-4` | `RX-1` | `RX-2` | `RX-3` | `RX-4` |
| `MN-5`..`MN-8` | — | `RX-2` | `RX-3` | `RX-4` |
| `FC-1`..`FC-5`, `FC-8`, `FC-9` | `RX-1` | `RX-2` | `RX-3` | `RX-4` |
| `FC-6`, `FC-7`, `FC-10` | — | `RX-2` | `RX-3` | `RX-4` |
| `PL-1`..`PL-4` | `RX-1` | `RX-2` | `RX-3` | `RX-4` |
| `PL-5`, `PL-6` | — | `RX-2` | `RX-3` | `RX-4` |
| `SC-1`..`SC-8` | — | `RX-2` (E2E) | `RX-3` (Compose/Device) | `RX-4` (UI/Sim) |

---

## 6. Critical Path, Rollback & Replan Triggers

- **Critical path:** `RX-0 → RX-1 → {RX-2 ∥ RX-3 ∥ RX-4} → RX-5`.
- **Safe coexistence & rollback.** Tier 1/2/3 optional indicators and the Top Warning Banner depend on server payload presence (`hourlyDetails`, `CoordinateWarnings`, `CoordinateAirForecast`, `CoordinatePollenForecast`). Server1 flags default to `false` for `CAMS_EUROPE_POLLEN_ENABLED`, `METEOFRANCE_VIGILANCE_ENABLED`, and `AEMET_WARNINGS_ENABLED`, and `POLLEN_MONTHLY_REQUEST_CAP` defaults to integer `0`. Rollback is per provider and takes effect on new server responses without a client release. The coordinate pollen cases below follow [gateway routing](../server/routes/gateway.js) and [provider selection](../server/lib/pollen/coordinateForecast.js).
  - Disabling every eligible provider guarantees coordinate pollen omission after applicable caches expire. In a dual-covered market such as Berlin, set `CAMS_EUROPE_POLLEN_ENABLED=false` and `POLLEN_MONTHLY_REQUEST_CAP=0`.
  - In the same market with CAMS off, a positive Google cap and a valid Google key allow a Google budget reservation. If the reservation is admitted and Google returns a valid forecast for that country within the request deadline, clients display `source: "google"` with `dateUtc` under `PL-2`.
  - With that same configuration, a denied reservation gives `{available: false}` on the follow-up request and clients silently omit coordinate pollen after applicable caches expire (`PL-4`). A fresh weather response can still advertise pollen availability because the gateway checks provider eligibility before reservation.
  - Already-cached payloads can remain visible until their validity expires or a reload, city switch, or refetch replaces them. Apply `freshUntil` / `effectiveEnd` for warnings, 1 hour for coordinate air forecasts, and 24 hours from `retrievedAt` for coordinate pollen. KMA domestic pollen remains independent of coordinate pollen availability (`PL-3`).
- **Replan if:**
  - Removing `"KR"` fallback in `AppLocale` / `ShellLocale` changes analytics default collection behavior unexpectedly for an unmanaged locale outside `KR` (verify `TrafficType` / `AnalyticsGuard` expectations in `RX-1`; keep `Locale.current.region` on iOS exclusively in `Ads/Monetization.swift`).
  - Open `#3280` foldable layout PRs (`#3303`, `#3306`) alter `TabMenu` or `WeatherPageView` safe-area signatures before `RX-3`/`RX-4` start (rebase and adapt write scopes).
  - A portal fails browser navigation during `RX-2`/`RX-3`/`RX-4`. Recheck the authority's published destination and update the [spec §4.2](../specs/issue-2613-regional-ux.md) and RX-1 policy and fixture together when a replacement is verified. Record environment-specific failures separately.

### AR and CO portal follow-up (2026-12-04)

RX-2 Chromium QA reopened this check after SMN returned HTTP 403 and IDEAM's former `/web/pronosticos-y-alertas` path timed out. The follow-up used headed Chromium 153.0.8010.12 on a Linux datacenter host starting at 19:10 UTC. Each direct navigation had a 12-second deadline. This scoped follow-up targets `integration/2613-localization`.

- **CO.** IDEAM's published `/pronosticos-y-alertas` page lists the forecast and alert bulletins, the daily interactive report and hydrological alerts. The RX-1 policy uses that address across Web, Android and iOS. Both the former and current paths timed out in headed Chromium on this host. The separately retrieved official content confirms the published destination. Browser reachability on end-user networks remains unverified. [IDEAM Pronósticos y Alertas](https://www.ideam.gov.co/pronosticos-y-alertas)
- **AR.** Headed Chromium received HTTP 403 with a challenge page from the registered SMN portal. The national SMN landing page and Buenos Aires City guidance both returned HTTP 200 and linked to that same portal. The coastal Prefectura link timed out, and the published SMN advisory subdomain did not resolve on this host. The reachable government pages provide forecasts or guidance and link out for national alerts. No usable alternative for current nationwide alerts was verified, so retain the registered SMN portal. Access from an end-user network remains unverified. [WMO authority register](https://alertingauthority.wmo.int/authorities.php?recId=4) · [National SMN page](https://www.argentina.gob.ar/smn) · [Buenos Aires guidance](https://buenosaires.gob.ar/seguridad/alertas-y-advertencias-meteorologicas) · [Prefectura alerts directory](https://www.argentina.gob.ar/prefecturanaval/pronosticos-alertas-meteorologicas)
