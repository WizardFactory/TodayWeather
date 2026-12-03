# Plan: foldable screens for iPhone Duo and Galaxy Z Fold8 (#3280)

Requirements: [#3280](https://github.com/WizardFactory/TodayWeather/issues/3280). Screen definition: [spec](../specs/issue-3280.md) (window states W1–W7, rules FR-1 to FR-11, geometry cases `FD-01`–`FD-16`, decisions D1–D4, acceptance AC1–AC7). CI placement follows [CI tiers](../docs/development/ci-tiers.md).

Planned against `origin/master` at `71e4b9e69` (device observations collected on `b27b44dd4` and Play 2.1.0 on Fold8 in Samsung Remote Test Lab). Since `b27b44dd4`, `origin/master` has merged `#3270` (PR #3271, Android floating bottom stack), `#3263` (PR #3287, iOS retirement of native ad cards and interstitials), `#3276` (PR #3284, Android modal focus stack), and `#3277` (PRs #3281–#3302, WebApp native in-feed ads). Related open issues `#3297`, `#3298` and `#3299` touch shared shell, Places and tab-label files and require coordination noted below.

Status: approved by AK on 2026-12-03 (`D1`–`D4` settled as `(a)`; `T1` and `I1` authorized). This plan breaks down Phase 1 (`FR-1` to `FR-9`). Phase 2 (`FR-10`, `FR-11`: two panes and side navigation on W3) is held until D1 selects it after Phase 1 and `T0`.

## Repository facts that shape the split

- **iOS already ships edge to edge on iPhone Duo.** The store builds 2.0.3 and 2.1.0 carry `DTSDKName iphoneos27.2`. The W1 status-strip defect is already in users' hands, so `I1` ships first without waiting for fold work.
- **Exact iOS `I1` root cause (verified at `71e4b9e69`).** `ShellFrame` (`ios/TodayWeather/Shell/ShellView.swift`) reads `safeAreaInsets` into `ShellInsets(statusBar, top, bottom, leading, trailing)` and pads `HeaderBar`, `MenuBlock`, `BannerStripView`, `SideMenu`, `StartFrame`, `PlacesView`, `SettingsPages`, `AlarmsView` and `NationPageFrame`. Four gaps leave W1 broken:
  1. `WeatherPageView` (`ios/TodayWeather/Weather/WeatherPageView.swift`) and `AirPageView` (`ios/TodayWeather/Air/AirPageView.swift`) ignore `shellInsets.leading` and `shellInsets.trailing`.
  2. `WindowSizeReader` (defined in `ios/TodayWeather/Weather/WeatherPageView.swift`, called from `WeatherScreens.swift`) passes full `window.bounds.size` into `ChartMetrics(bodyWidth:, bodyHeight:)`, sizing hero, detail rows and charts to the full window instead of the content column (`window.width - leading - trailing`).
  3. `IonicPopupView`, `shell-notice` and `overlay` (`IonicLoadingView` / `IonicLoading`) in `ShellView.swift` and `StartView.swift` pad `.top` by `insets.statusBar` only, with no horizontal content-column inset.
  4. `ShellInsets.live(_:)` reads `UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first` instead of the view's own `window?.windowScene` (multi-scene hazard in W7).
- **iOS continuity trap (`WeatherScreens.windowChanged`).** `WeatherScreens.windowChanged(_:)` calls `openVisit(tab)` (incrementing `visits` and resetting horizontal chart scroll via `.id(content.visit)`) or `openAirVisit()` (rebuilding `AirScope`) whenever window size changes on unfold, close or turn.
- **iOS 27.1+ fold APIs vs Xcode 26.6 CI.** Installed Xcode 27.2 (`swiftlang-6.4.2`, `iPhoneOS27.2.sdk`) provides SwiftUI `GeometryProxy.reservedRegions(kind:options:layoutDirectionBehavior:)` (`ReservedRegion`, `.division`, `SwiftUICore`), UIKit `UIView.reservedRegionsOfKind:` (`UIView.h`) with `UIViewReservedRegion` (`UIViewReservedRegion.h`), and `UIHingeInteraction` (`API_AVAILABLE(ios(27.1))`). Both `.github/workflows/ios.yml` and `.github/workflows/ios-release.yml` still build on `macos-26` with `Xcode_26.6.app` (iOS 26.5 SDK), which lacks those symbols. Live fold reads must therefore sit behind `#if compiler(>=6.4)` and `if #available(iOS 27.1, *)` until CI runners move to Xcode 27.1+.
- **iOS simulator limits.** Xcode 27.2 with runtime `iOS-27-2-iPhone19-4` creates an iPhone Duo simulator (`466 × 678 pt` outer, `669 × 951 pt` inner, `@3x`). Neither `simctl` nor XCUITest opens, folds or turns it (`XCUIDevice.shared.orientation` has no effect on it); Device Hub's buttons (Closed, Partially Open, Open, Rotate Right) work via macOS Accessibility on an unlocked Mac, and `simctl io screenshot --display=primary-1` captures the inner display (`XCUIScreen.main` is outer).
- **CI tier placement ([CI tiers](../docs/development/ci-tiers.md)).**
  - iOS PR CI (`.github/workflows/ios.yml`) boots **no simulator**: it runs `swift test` (`ios/Core` package tests on macOS) and `xcodebuild build-for-testing`. App-hosted simulator suites (`TodayWeatherTests`: `ShellFitTests`, `IPadFitTests`, `WeatherFitTests`, `AirFitTests`, `BottomAreaFitTests`) and UI tests belong to `.github/workflows/ios-release.yml`; per `ci-tiers.md`, every PR that can change what the iOS app draws must run `ios-release.yml` on its head before merge.
  - Android PR CI (`.github/workflows/android.yml`) runs `:core-domain:test`, JVM + Robolectric fit suites (`ShellFit*Test`, `BottomAreaFitTest`, per-screen `*FitTest`), `:app:assembleDebug` and `:baselineprofile` compilation. `.github/workflows/android-release.yml` runs `WindowFitDeviceTest` (`run-window-fit.sh`) and `ShellFitDeviceTest` (`run-shell-fit.sh`) on hosted emulators.
  - WebApp PR CI (`.github/workflows/web.yml`) runs `npm run typecheck`, `npm test` and both the ad-free (`npm run test:e2e`) and fixture-ads (`npm run test:e2e:ads`) Playwright suites via root `playwright.config.ts` inside the offline network namespace (`scripts/web-e2e-offline.sh`).
- **Android state at `71e4b9e69`.** `compileSdk = 37`, `targetSdk = 36`, `minSdk = 24`, no `androidx.window` dependency yet. `#3270` landed `FloatingStack.kt`, `PageViewport.kt`, `BottomArea.kt` (`menuPixels`), opaque rounded `TabMenu` up to 600 dp, and fixed-space `BannerStripBox` above the menu. `#3276` landed `ModalFocusStack` and `OverlayKeyboardFocusTest`. Open `#3297` (first-frame nav-bar inset omitted on recreation) and `#3298` (Saved Places `remember` + `key(page)` losing scroll/search/edit on recreation) directly affect FR-7 continuity; `#3299` touches Android header accessibility labels, attribution wrapping and iOS `BottomAreaView.swift` tab accessibility labels.
- **Fold8 real device facts.** Remote Test Lab SM-F971N (Android 17, 420 dpi) verified `1248 × 1972 px` (`475 × 751 dp`) cover and `2448 × 1848 px` (`933 × 704 dp`) open. The open display carries One UI's taskbar along the bottom edge (absent from the emulator) and the inner camera dot at the leading edge in portrait.
- **WebApp state at `71e4b9e69`.** `#3277` landed `<AdSlot>` (`web/src/ads/AdSlot.tsx`) on weather, air and saved places; `web/src/style.css` switches drawer/sidebar at 768 px; `web/e2e/mobile.spec.ts` already demonstrates offline fixture routing (`docs/rewrite/examples/client-kma-response.json`).

## Decisions

| ID | Decision | Owner | State |
| --- | --- | --- | --- |
| D1 | Phase 1 only, or Phase 1 and Phase 2 | AK | Settled: (a) Phase 1 now (AK, 2026-12-03) |
| D2 | iPhone Duo closed display: bottom menu or side strip | AK | Settled: (a) bottom menu (AK, 2026-12-03) |
| D3 | Banner while half folded like a book (W5) | AK | Settled: (a) trailing half (`~348 pt` Duo, `~426 dp` Fold8), omitted below `320` or if BA-7 fails (AK, 2026-12-03) |
| D4 | WebApp in this issue | AK | Settled: (a) yes (AK, 2026-12-03) |
| P1 | Shared pure `FoldDivision` model beside `BottomArea` in `TWDomain` and `core-domain`, testing `FD-01`–`FD-16` verbatim (as #3246 did) | Plan | Proposed |
| P2 | Automated iOS tests inject window sizes, insets and `FoldDivision`; real Duo poses are checked via scripted Device Hub pass on an unlocked Mac (recorded in iOS release runbook) | Plan | Proposed (forced by simulator limits) |
| P3 | Guard iOS 27.1+ `reservedRegions` reads behind `#if compiler(>=6.4)` and `#available(iOS 27.1, *)` so PR CI stays green on Xcode 26.6 while local/release Xcode 27.2 builds ship live Duo fold reads; track CI Xcode 27.1+ upgrade separately | Plan | Proposed |
| P4 | Coordinate Android FR-7 continuity (`A2`) with `#3297` and `#3298` rather than duplicating fixes: rebase onto them if merged first, or absorb remaining scroll-anchor retention cleanly if still open | Plan | Proposed |

## User scenarios

| ID | User and goal | Prerequisites | Steps | Expected | Failure path | Covers |
| --- | --- | --- | --- | --- | --- | --- |
| US1 | iPhone Duo owner reads hourly weather on closed phone | Saved place, closed, portrait (W1) | Open app; scroll hourly; switch to Daily and Air | Chart, cards and hero stay inside content column; nothing under clock strip; menu centred in column; backgrounds fill full width | Largest text size: same holds; banner omitted if viewport < 360 (BA-7) | FR-2, AC1 (`I1`) |
| US2 | Owner opens device while reading | US1 scrolled to detail card | Open device flat (W1 → W3) | Same tab, place and card at top; no network reload; W3 layout | Opened during refresh: refresh completes once | FR-7, AC3 (`I3`, `A2`) |
| US3 | Owner half folds device like a book | Open, landscape, Hourly (W3) | Fold to ~90° (W5); tap bell; open a popup (pollen or source) | Hero in leading half; 2+2 tabs on either side of division; popup and banner on trailing side; all targets tappable | Fold reported and removed quickly: settles cleanly without scroll jump | FR-3 to FR-5, FR-8, AC1, AC2 (`I2`, `A1`) |
| US4 | Owner stands device like a laptop | Open, portrait, Saved Places (W4) | Fold (W6); tap search field; type | Field stays in top half above keyboard; list keeps ≥ 1 row visible | Keyboard closed: list returns cleanly | FR-3, FR-4, AC1, AC2 (`I2`, `A1`) |
| US5 | Owner turns closed phone | Closed, landscape, any tab (W2) | Turn to landscape; scroll; open nationwide map | Complete first block (hero); every action reachable; whole map visible or scrollable; no banner | Largest text size: page still scrolls to every action | FR-6, AC4 (`I3`, `A2`) |
| US6 | Fold8 owner opens and closes device | Android app with saved place | Close on Air at PM2.5; reopen; rotate | Air tab at PM2.5 kept across fold/unfold/recreation; no exit or start page | Process reclaimed: saved tab and place restore | FR-7, AC3 (`A2`) |
| US7 | Owner uses WebApp in browser on either device | Saved place in browser | Open WebApp closed and open; turn | Drawer < 768 px, sidebar at 951 px; zero horizontal overflow across weather, air, places, nation, warnings, settings, dialogs | Offline: existing offline state within window | AC5 (`W1`) |
| US8 | Maintainer edits a page layout later | PR editing a page view | Run fit suites | Control placed under strip or across division fails named `FD-*` or fit assertion with screen, state and element | Missing fixture or out-of-date reference fails explicitly | AC1, AC2 (`I1`, `I2`, `A1`) |

## Tasks and PR map

Each PR is one coherent, reviewable merge unit targeting `master`. Coordinator serializes `ShellView.swift`/`BottomAreaView.swift` (`I1`→`I2`→`I3` and `#3299`) and `Shell.kt`/`MainActivity.kt` (`A1`→`A2` and `#3297`–`#3299`).

| PR | Task | Purpose | Base | Depends on | Owned write scope | CI Tier |
| --- | --- | --- | --- | --- | --- | --- |
| — | **T0** | Remaining evidence: Duo W2–W7 via Device Hub, Fold8 post-#3270 banner, GA4/Play foldable share | — | Unlocked Mac | `reports/sdlc/foldable-layouts/`, `docs/evidence/` (selected) | Local / RTL |
| 1 | **T1** | Shared contract: record D1–D4, finalize `FD-01`–`FD-16` and plan | `master` | AK decisions D1–D4 | `specs/issue-3280.md`, `plans/issue-3280.md` | Artifact policy + links |
| 2 | **I1** | iOS content column & status strip fix (urgent live fix; may start on AK's word before T1 merges) | `master` | T1 (FR-2 only) | `ios/TodayWeather/Shell/ShellView.swift`, `Start/StartView.swift`, `Weather/WeatherPageView.swift`, `Weather/WeatherScreens.swift`, `Air/AirPageView.swift`, hosted tests | PR CI + `ios-release.yml` on head |
| 3 | **I2** | iOS `FoldDivision` (`TWDomain`) & fold-aware UI | `master` | T1, I1 | `ios/Core/Sources/TWDomain/Shell/{FoldDivision.swift,BottomArea.swift}`, `TWDomainTests/FoldDivisionTests.swift`, `ios/TodayWeather/Shell/{FoldDivisionReader.swift,ShellView.swift,BottomAreaView.swift}`, `StartView.swift`, `WeatherPageView.swift`, `AirPageView.swift`, `NationPageView.swift`, `AlarmsView.swift`, `Share/WeatherShare.swift`, hosted tests | PR CI + local Xcode 27.2 + `ios-release.yml` |
| 4 | **I3** | iOS W2 short window, W3 width caps, FR-7 continuity & manual | `master` | I1, I2 | `WeatherScreens.swift`, `WeatherPageView.swift`, `AirPageView.swift`, `Places/{PlacesView.swift,PlacesScreens.swift}`, `StartView.swift`, `Settings/SettingsPages.swift`, `AlarmsView.swift`, `NationPageView.swift`, `docs/user/ios-app/` | PR CI + `ios-release.yml` + Device Hub runbook |
| 5 | **A1** | Android `androidx.window`, `FoldDivision` (`core-domain`) & fold-aware UI | `master` | T1 | `android/gradle/libs.versions.toml`, `app/build.gradle.kts`, `core-domain/.../shell/{FoldDivision.kt,BottomArea.kt}`, `FoldDivisionTest.kt`, `ui/shell/{FoldDivisionReader.kt,Shell.kt,FloatingStack.kt,Popup.kt}`, `StartScreen.kt`, `LocationPopups.kt`, `WeatherPage.kt`, `AirScreen.kt`, `NationScreens.kt`, `AlarmsScreen.kt`, JVM fit tests, `WindowFitDeviceTest.kt` | PR CI + `android-release.yml` |
| 6 | **A2** | Android Fold8/Ultra sizes, W2 short window, W3 width caps, FR-7 continuity & manual | `master` | A1 (coord. `#3297`, `#3298`) | Fit suites (`ShellFitTest`, `BottomAreaFitTest`, per-screen `*FitTest`), `WeatherPage.kt`, `NationScreens.kt`, `StartScreen.kt`, `PlacesTab.kt`, `SettingsPages.kt`, `AlarmsScreen.kt`, `WindowFitDeviceTest.kt`, `run-window-fit.sh`, `docs/user/android-app/` | PR CI + `android-release.yml` + RTL check |
| 7 | **W1** | WebApp foldable sizes & e2e coverage (if D4=`a`) | `master` | T1 (D4) | `web/e2e/foldable.spec.ts`, `web/e2e/ads-*.spec.ts`, `web/src/{style.css,App.tsx,Weather.tsx,ConfirmDialog.tsx}` | PR CI (`web.yml` offline Playwright) |

Note on Archify: Phase 1 changes client layout geometry only (no server routes, collectors, storage or ad-delivery architecture changes), so Archify diagram regeneration is excluded unless a PR alters shell or ad-delivery flow diagrams.

## Task handoffs

### T0 · Remaining evidence & foldable traffic share

- **Outcome.** Complete [spec](../specs/issue-3280.md) observations for iPhone Duo W2–W7, verify post-`#3270` Android banner placement and fill at Fold8 W1/W3/W5 widths, and record foldable session share from GA4 device model and Play device catalog (informs D1 Phase 2).
- **Inputs & dependencies.** Unlocked Mac (~25 min) for Device Hub Accessibility clicks; existing ad-free test build (`reports/sdlc/foldable-layouts/ios/`).
- **Checks.** Distinct captures covering W2, W3, W4, W5, W6 across main tabs, menu, dialogs and nationwide map; promote selected captures to `docs/evidence/` if retained beyond PR evidence.

### PR-1 (T1) · Shared contract (docs PR)

- **Outcome.** Spec and plan on `master` with D1–D4 settled, `FD-01`–`FD-16` locked, and task boundaries authoritative for `I1`–`I3`, `A1`–`A2` and `W1`.
- **Owned scope.** `specs/issue-3280.md`, `plans/issue-3280.md`.
- **Checks.** Every relative markdown link and anchor resolves; `python3 scripts/check-artifact-policy.py --staged` exits 0; zero code edits.

### PR-2 (I1) · iOS content column & status strip fix

- **Outcome.** US1 and FR-2 pass on Duo W1 (and all other safe-area configurations): foreground content, charts, cards, popups, notices and loading overlays sit inside `window - leading - trailing`, while theme/photo backgrounds extend full width under the trailing status strip.
- **Owned scope.** `ios/TodayWeather/Shell/ShellView.swift`, `Start/StartView.swift`, `Weather/WeatherPageView.swift`, `Weather/WeatherScreens.swift`, `Air/AirPageView.swift`, and hosted tests (`WeatherFitTests.swift`, `ShellTests.swift`, `BottomAreaFitTests.swift` or new `FoldableContentColumnTests.swift`).
- **Design requirements.**
  - Fix `ShellInsets.live(_:)` (`ShellView.swift`) to read `statusBarManager` from the probe's own `window?.windowScene` rather than `.first`.
  - Keep `colors.header`, `PhotoBox`, `colors.card` and `colors.page` full-bleed under the trailing strip; pad foreground content (`HeaderBlock` arrows + `MainBox`, hourly/daily charts, card bodies, `AirHeader`, `AirGaugeView`, `AirChartView`, `AirDailyCells`, `AirCellRow`, `AirRows`, `AttributionView`, `TrackingNotice`, `IonicPopupView` card, `shell-notice`, `IonicLoadingView` / `IonicLoading` box) by `shellInsets.leading` and `shellInsets.trailing`.
  - Pass content-column width (`window.width - leading - trailing`) into `ChartMetrics(bodyWidth:, bodyHeight:)` in `WeatherScreens.swift` and re-measure when side insets change without triggering network reloads.
- **Checks.** PR CI (`ios.yml`: `swift test`, `xcodebuild build-for-testing`); mandatory `ios-release.yml` on PR head before merge (`ci-tiers.md`) with hosted tests at `466 × 678` and `951 × 669` (`trailing = 80`) asserting zero text/control frame intersects `[width - 80, width]`; local Duo simulator captures of S01–S12 attached to PR.
- **Replan if.** Any chart or table (`HourlyChartView`, `DailyChartView`, `AirChartView`) assumes `bodyWidth == window.bounds.width` in scroll-offset math and clips horizontally inside the padded column.

### PR-3 (I2) · iOS `FoldDivision` model & fold-aware layout

- **Outcome.** US3, US4, FR-3, FR-4, FR-5 and AC1 hold on injected vertical/horizontal divisions and Device Hub W5/W6 passes.
- **Owned scope.**
  - `ios/Core/Sources/TWDomain/Shell/FoldDivision.swift` (new) + `BottomArea.swift` (W5 half-width strip support) + `ios/Core/Tests/TWDomainTests/FoldDivisionTests.swift` (new, `FD-01`–`FD-16` verbatim).
  - `ios/TodayWeather/Shell/FoldDivisionReader.swift` (new): reads `GeometryProxy.reservedRegions(kind: .division, layoutDirectionBehavior: .mirrors)` behind `#if compiler(>=6.4)` and `if #available(iOS 27.1, *)`, falling back to `.none` on Xcode 26.6 / iOS < 27.1.
  - `ShellView.swift` (`@Entry var shellDivision`, `BarFrame`/`HeaderBar` W5 title band `FD-16`, `IonicPopupView`/`IonicLoading` FR-4), `BottomAreaView.swift` (`TabMenu` W5 2+2 split with ≥ 48 pt targets, `BannerStripView` W5 trailing-half placement per D3; coordinate with `#3299` tab accessibility fix), `StartView.swift` (W5 two-half split), `WeatherPageView.swift` & `AirPageView.swift` (W5 hero/grade block in leading pane), `NationPageView.swift` (W5 map in leading pane, mode bar avoiding division; W6 map in top pane), `AlarmsView.swift` (O14 FR-4), `Share/WeatherShare.swift` (verify `ShareAnchor` popover anchor on open display).
- **Checks.** PR CI (`ios.yml`: `swift test` runs `FD-01`–`FD-16` on macOS, `xcodebuild build-for-testing` proves Xcode 26.6 compatibility); local Xcode 27.2 build proving live reader compiles and passes hosted tests injecting W5 (`FD-05`) and W6 divisions over S01–S12 and popups; `ios-release.yml` on PR head; on an unlocked Mac, scripted Device Hub pass across W1–W6 that inspects live control/popup frames against reported `ReservedRegion` and status-strip bounds (`AC1`) and saves captures of W5 & W6 on Duo simulator.
- **Replan if.** Device Hub W5 `ReservedRegion.frame` shows `R - 32 < 320` or the trailing-pane adaptive banner consistently returns no-fill (switch banner rule to D3`(b)` in W5).

### PR-4 (I3) · iOS W2 short window, W3 width caps, FR-7 continuity & manual

- **Outcome.** US2, US5, FR-6, FR-7, FR-8, FR-9, AC3, AC4 and AC7 hold on iOS.
- **Owned scope.**
  - `WeatherScreens.swift`: fix `windowChanged(_:)` to recompute `ChartMetrics` and layout cleanly **without** incrementing `visits` or reloading weather data.
  - `WeatherPageView.swift`, `AirPageView.swift`: preserve vertical scroll position by content anchor across resize (`466 × 678 ↔ 951 × 669`), ensure complete hero in W2 first viewport with all actions reachable by scrolling.
  - `PlacesView.swift`, `PlacesScreens.swift`: W3 600 pt centred row cap, W2/W6 search field & typed text/edit state continuity with keyboard open.
  - `StartView.swift`, `SettingsPages.swift`, `AlarmsView.swift`, `NationPageView.swift`: W2 6 shortcuts + scrollable current-location action, W2 full/scrollable map and O14 Save/Cancel reachability, W3 600 pt centred rows/cards/mode bar and scaled/centred nationwide map.
  - Verify launch image (`LaunchScreen.storyboard`) and existing widgets (`WeatherWidget/`) render cleanly on closed and open Duo without clipping; update iOS manual (`docs/user/ios-app/`) with actual closed and open screenshots via `screenshot-manual` skill and visually check rendered PDF.
- **Checks.** PR CI (`ios.yml`); `ios-release.yml` on PR head; hosted resize continuity test (`466 × 678 ↔ 951 × 669` on each main tab); scripted Device Hub pass on an unlocked Mac transitioning Duo across open (`W1 → W3`), close (`W3 → W1`) and rotate (`W1 ↔ W2`, `W3 ↔ W4`) on each main tab and asserting live continuity (`AC3`: tab, place, scroll anchor, popup, search text) plus `AC1` frame clearance, recorded in the iOS release runbook; `python3 scripts/check-artifact-policy.py --staged`.

### PR-5 (A1) · Android `FoldDivision` model & fold-aware layout

- **Outcome.** US3, US4, FR-3, FR-4, FR-5 and AC2 (fold-awareness) hold on Android without violating `#3246` / `#3270` fixed banner strip non-overlap or `#3276` modal focus semantics.
- **Owned scope.**
  - `android/gradle/libs.versions.toml`, `android/app/build.gradle.kts`: add stable `androidx.window:window` compatible with `compileSdk = 37`, `minSdk = 24`, AGP 9.5.1.
  - `android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/shell/FoldDivision.kt` (new) + `BottomArea.kt` (W5 half-width strip support and `groupLeastPx(density)` pixel boundary matching `menuLeastPx(density)`) + `FoldDivisionTest.kt` (`FD-01`–`FD-16` verbatim, including 420 dpi `278 px` vs `279 px` tab-split threshold and `PollenDialog` width `300 dp`).
  - `ui/shell/FoldDivisionReader.kt` (new, collects `WindowInfoTracker.windowLayoutInfo` from the `ComponentActivity` into `LocalFoldDivision`, mirroring horizontally for RTL), `Shell.kt` (header title band `FD-16`; coordinate with `#3299`), `FloatingStack.kt` (W5 2+2 `TabMenu` with ≥ 48 dp targets, `BannerStripBox` trailing-half placement per D3 preserving fixed space & `BannerStrip` stability), `Popup.kt` (FR-4 preserving `width`/`widthFraction` per caller), `StartScreen.kt` & `LocationPopups.kt`, `WeatherPage.kt` & `AirScreen.kt` (W5 hero/grade block in leading pane), `NationScreens.kt` (W5 map in leading pane, mode bar avoiding division; W6 map in top pane), `AlarmsScreen.kt` (O14 FR-4).
  - JVM Robolectric fit tests injecting fake separating vertical & horizontal `FoldDivision`; extend `android/app/src/androidTest/java/net/wizardfactory/todayweather/WindowFitDeviceTest.kt` to check `HALF_OPENED` state on `tw_*fold*`.
- **Checks.** PR CI (`android.yml`: `:core-domain:test`, `:app:testDebugUnitTest`, `:app:assembleDebug`, `:baselineprofile` compile); Release CI (`android-release.yml` foldable `window-fit` & `shell-fit` jobs on PR head).
- **Replan if.** `androidx.window` version triggers desugaring/R8 or dependency conflicts with AGP 9.5.1, or `ModalFocusStack` (`#3276`) drops focus when `Popup` switches pane on posture change.

### PR-6 (A2) · Android Fold8/Ultra sizes, W2 short window, W3 width caps, FR-7 continuity & manual

- **Outcome.** US2, US5, US6, FR-6, FR-7, FR-8, FR-9, AC2, AC3, AC4 and AC7 hold on Android.
- **Dependencies.** `A1`. **Must coordinate with `#3297` and `#3298`**: rebase onto both once merged; if either remains open when `A2` starts, coordinate with coordinator on `Shell.kt`/`MainActivity.kt` ownership so scroll-offset restoration on recreation and Saved Places state persistence are not duplicated.
- **Owned scope.**
  - Fit test matrices (`ShellFitTest.kt`, `BottomAreaFitTest.kt`, `ForecastFitTest.kt`, `AirFitTest.kt`, `PlacesFitTest.kt`, `NationFitTest.kt`, `StartFitTest.kt`, `AlarmsFitTest.kt`, `SettingsFitTest.kt`, `DialogsFitTest.kt`) adding Fold8 (`475 × 751`, `751 × 475`, `933 × 704`, `704 × 933 dp`, plus `933 × 704` with 56 dp One UI taskbar bottom inset) and Fold8 Ultra (`411 × 960`, `859 × 954`, `954 × 859 dp`).
  - W2 fixes in `WeatherPage.kt` and `NationScreens.kt` (complete hero in first viewport; hourly chart & S10/S11 map visible or scrollable without being cut by bottom area; BA-7 banner omission).
  - W3 600 dp centred width caps & map centring in `StartScreen.kt`, `PlacesTab.kt`, `SettingsPages.kt`, `AlarmsScreen.kt`, `NationScreens.kt`.
  - `WindowFitDeviceTest.kt` & `android/tools/large-screen/run-window-fit.sh`: assert FR-7 continuity (selected tab, place, scroll anchor, open popup, typed search text) across fold, unfold, half-open and rotate on `tw_api36_fold`.
  - Android manual (`docs/user/android-app/`) updated with actual closed and open screenshots via `screenshot-manual` skill and visually checked PDF.
- **Checks.** PR CI (`android.yml`); Release CI (`android-release.yml`, foldable `window-fit` & `shell-fit`); pre-release Samsung RTL SM-F971N check verifying taskbar inset and W5 banner fill; `python3 scripts/check-artifact-policy.py --staged`.

### PR-7 (W1) · WebApp foldable sizes & e2e coverage

- **Outcome.** US7 and AC5 pass at all four foldable window sizes (`466 × 678`, `678 × 466`, `669 × 951`, `951 × 669`) with zero horizontal overflow in both ad-free and fixture-ads builds, and with zero segment-boundary intersections when two viewport segments are reported.
- **Owned scope.**
  - `web/e2e/foldable.spec.ts` (new): covers `/weather/:place/hourly`, `/weather/:place/daily`, `/weather/:place/air`, `/locations`, `/nation/weather`, `/nation/air`, `/warnings`, `/settings` and `ConfirmDialog` at the four sizes using offline fixture routes, plus two-segment checks (`horizontal-viewport-segments: 2` at `951 × 669` and `vertical-viewport-segments: 2` at `669 × 951`) asserting `ConfirmDialog`, header controls and the sidebar edge do not cross the reported segment boundary.
  - Extend or add fixture-ads size check (`web/e2e/ads-*.spec.ts`) to assert `<AdSlot>` does not cause horizontal overflow at the four sizes.
  - Fixes in `web/src/{style.css,App.tsx,Weather.tsx,ConfirmDialog.tsx}` for any overflow, drawer/sidebar edge or short-viewport issue found, plus `@media (horizontal-viewport-segments: 2)` / `(vertical-viewport-segments: 2)` rules using `env(viewport-segment-*)`.
- **Checks.** PR CI (`web.yml`: `npm run typecheck`, `npm test`, `scripts/web-e2e-offline.sh npm run test:e2e`, `scripts/web-e2e-offline.sh npm run test:e2e:ads`).

## Requirement, surface and acceptance traceability

| Commitment / Criterion | Owning task(s) | Verification |
| --- | --- | --- |
| `FR-1`, `FR-8`, `FR-9` | `I1`–`I3`, `A1`–`A2`, `W1` | Fit suites (`48×48` targets, `groupLeastPx`, fit oracle across W1–W7) |
| `FR-2` (content column, strip underlays) | `I1`, `A1` | `I1` hosted `trailing = 80` fit tests; Duo W1–W3 simulator captures |
| `FR-3`–`FR-5`, `FD-01`–`FD-16` | `T1`, `I2`, `A1`, `W1` | `FoldDivisionTests` (`swift test`), `FoldDivisionTest` (JVM), hosted & Robolectric injected-division suites, live Device Hub W5/W6 & `WindowFitDeviceTest` |
| `FR-6` (W2 short window) & `AC4` | `I3`, `A2` | Hosted/Robolectric W2 `678 × 466` / `751 × 475` fit & scroll reachability checks |
| `FR-7` (continuity) & `AC3` | `I3`, `A2`, `W1` | Hosted resize test (`466 × 678 ↔ 951 × 669`), live Device Hub open/close/rotate assertions, `WindowFitDeviceTest` fold/unfold/rotate |
| `FR-10`, `FR-11` (*Phase 2*) | Held until D1=`b` | Phase 2 mock-ups & rail/pane breakdown if D1 selects it |
| Surfaces: `X1`, `O19`, `S01`–`S12`, `O01`–`O17`, `X8`–`X9`, Launch, Widgets | `I1`–`I3`, `A1`–`A2` | Per-PR owned scope (`LaunchScreen.storyboard` & `WeatherWidget/` checked in `I3`; Android splash/widgets in `A2`) |
| `AC1`, `AC2`, `AC5`, `AC6`, `AC7` | `I1`–`I3`, `A1`–`A2`, `W1`, `T0` | `AC6` done (2026-12-03 SM-F971N); `AC1` in `I1`/`I2` (+ live Device Hub frame check); `AC2` in `A1`/`A2`; `AC5` in `W1` (4-size overflow + 2-segment assertions); `AC7` in `I3`/`A2` manuals |

## Critical path, ready frontier and parallelism

- **Critical path:** `T1 → I1 → I2 → I3` (iOS) and `T1 → A1 → A2` (Android, coordinating `#3297` and `#3298`), with `W1` running in parallel after `T1` and `T0` running alongside everything. Because Duo W1 defects are live in 2.0.3/2.1.0, `I1` may start ahead of `T1` merge on AK's authorization.
- **Ready frontier:** `D1`–`D4` settled (2026-12-03); `T1` (docs PR) and `I1` (iOS content column fix) underway; remaining `T0` Duo Device Hub captures queued for an unlocked Mac.
- **Shared-file serialization:** Coordinator owns merges across `ShellView.swift`/`BottomAreaView.swift` (`I1`→`I2`→`I3` and `#3299`) and `Shell.kt`/`MainActivity.kt` (`A1`→`A2` and `#3297`–`#3299`), rebasing each sequential PR on `master` before push.

## Risks and replan triggers

| Risk | Effect | Response |
| --- | --- | --- |
| One UI taskbar on Fold8 open display is absent from emulator | Page height on real Fold8 is ~48–56 dp shorter than emulator | `A2` includes a 56 dp bottom-inset Fold8 test case; verify banner & last-row fit on RTL before release |
| Actual Duo W5 `ReservedRegion.frame` narrows `R` below `352 pt` | Trailing-half banner falls under `320 pt` or fails AdMob fill | `FoldDivision` (`FD-13`) omits banner `< 320 pt`; switch D3 to `(b)` if fill fails in `T0` |
| CI runs Xcode 26.6 (`ios.yml`, `ios-release.yml`) | Un-guarded iOS 27.1 APIs fail CI compilation | Guard behind `#if compiler(>=6.4)` and `#available(iOS 27.1, *)` (`P3`) and verify live build locally on Xcode 27.2 |
| `WeatherScreens.windowChanged` resize resets chart scroll & reloads | Fails FR-7 continuity on Duo unfold/turn | Refactor `windowChanged` in `I3` to update `ChartMetrics` in place while preserving visit identity |
| Concurrent edits in `#3297`, `#3298`, `#3299` | Merge conflicts or duplicate continuity fixes in `Shell.kt`, `MainActivity.kt`, `BottomAreaView.swift` | Rebase sequentially (`P4`); coordinate `BottomAreaView.swift` (`I2`) and `Shell.kt` (`A1`) with `#3299` |
| AdMob non-overlap rule (#3246 / #3270 design E) | Banner moved for W5 must keep fixed reserved space | Keep fixed `BannerStripBox` & `BannerStrip` transition rules in `A1` and `I2` |
| D1 selects Phase 2 | W3 centred 600 pt Phase 1 rules are replaced by two panes + rail | `FoldDivision` (`FD-01`–`FD-16`) and phase 1 division tests remain valid; replan W3 row targets only |

## Open items for AK

1. Review and merge authorization for **`T1`** (`specs/issue-3280.md` + `plans/issue-3280.md`) and **`I1`** once ready, plus authorization to start **`I2`**, **`A1`** and **`W1`**.
2. Mac screen unlocked for ~25 minutes so **`T0`** Device Hub captures for iPhone Duo W2–W7 can run (Accessibility already granted; Samsung RTL sign-in complete).
