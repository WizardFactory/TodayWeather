# Foldable screens: iPhone Duo and Galaxy Z Fold8 (#3280)

Screen definition for the foldable states of native iOS, native Android and the WebApp. Requirements: [#3280](https://github.com/WizardFactory/TodayWeather/issues/3280). Delivery: [plan](../plans/issue-3280.md). Screen and dialog IDs (S01–S12, O01–O19, X1–X11) are those of the [screen specifications](../docs/rewrite/screen-specifications.md) and the [Android](../android/parity.md) and [iOS](../ios/parity.md) parity records.

Status: approved by AK on 2026-12-03 for Phase 1 (`FR-1` to `FR-9`; [decisions](#decisions-for-ak) D1–D4 settled as `(a)`). The rules marked *Phase 2* (`FR-10`, `FR-11`) are held pending Phase 1 captures and `T0` foldable traffic share. Nothing here is implemented yet (`I1` authorized; `T1` opens the docs PR). Device observations were collected on `b27b44dd4` (and Play 2.1.0 on Fold8 in Samsung Remote Test Lab); `origin/master` (`71e4b9e69`) has since merged `#3270` (PR #3271, Android floating bottom stack), `#3263` (PR #3287, iOS retirement of native ad cards and interstitials), `#3276` (PR #3284, Android modal focus stack), and `#3277` (PRs #3281–#3302, WebApp native in-feed ads).

## Sources

| Source | Used for |
| --- | --- |
| Apple, [Designing for iPhone Duo](https://developer.apple.com/design/human-interface-guidelines/designing-for-iphone-duo) (HIG, 2026-09-09) | Size classes per display, reserved regions, vertical controls, fold behaviour |
| Apple Tech Talks [111461](https://developer.apple.com/videos/play/tech-talks/111461/), [111466](https://developer.apple.com/videos/play/tech-talks/111466/), [111463](https://developer.apple.com/videos/play/tech-talks/111463/), [111464](https://developer.apple.com/videos/play/tech-talks/111464/) | SDK behaviour (iOS 27.1 SDK runs edge to edge), asymmetric safe areas, `ReservedRegion`, `onHingeChange`, `ArrangementView` (iOS 27.1) |
| Apple forum, [iPhone Duo Group Lab summary](https://developer.apple.com/forums/thread/847644) (Apple engineer's answers) | Custom tab bars are not moved by the system; widget families |
| Samsung, [Designing for foldables](https://developer.samsung.com/one-ui/largescreen-and-foldable/designing_for_foldable.html), [Layout design for large screens](https://developer.samsung.com/one-ui/largescreen-and-foldable/large_screen_layout.html) | App continuity, Flex mode, width classes, navigation rail |
| Android, [restrictions ignored in Android 17](https://developer.android.com/about/versions/17/changes/ff-restrictions-ignored), [window size classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes), [fold awareness](https://developer.android.com/develop/ui/compose/layouts/adaptive/foldables/make-your-app-fold-aware), [large screen quality](https://developer.android.com/docs/quality-guidelines/large-screen-app-quality) | `FoldingFeature`, breakpoints, Tier 3 and Tier 2 checks |
| Google Mobile Ads, [multiple windows and foldables](https://developers.google.com/ad-manager/mobile-ads-sdk/ios/multiscene) | Banner width from the safe area, reload on a new width |

The guidance agrees on one point: one layout that follows the window's size, its insets and the fold, with no layout per device model.

## Window states

Both devices close to a short, wide phone display and open to a display of about 950 × 670 with a vertical fold through its centre.

| ID | State | iPhone Duo (pt) | Galaxy Z Fold8 (dp) | Classes |
| --- | --- | --- | --- | --- |
| W1 | Closed, portrait | 466 × 678 | 475 × 751 | iOS compact width, regular height. Android compact width |
| W2 | Closed, landscape | 678 × 466 | 751 × 475 | iOS compact, compact. Android medium width, compact height |
| W3 | Open and flat, landscape | 951 × 669 | 933 × 704 | iOS regular, regular. Android expanded width |
| W4 | Open and flat, portrait | 669 × 951 | 704 × 933 | iOS regular, regular. Android medium width |
| W5 | Half folded, fold vertical ("book") | W3 with a division at the centre x | W3 with a separating vertical `FoldingFeature` | as W3 |
| W6 | Half folded, fold horizontal ("laptop") | W4 with a division at the centre y | W4 with a separating horizontal `FoldingFeature` | as W4 |
| W7 | Two apps side by side on the open display | about 470 × 669 | about 460 × 704 | compact width |

- **iPhone Duo, verified.** The iPhone Duo simulator of Xcode 27.2 (runtime iOS 27.2, 24B91016s) reports an outer display of 1398 × 2034 px and an inner display of 2007 × 2853 px, both at scale 3. Apple publishes pixels only (1398 × 2034 and 1878 × 2670): the inner display renders larger than its panel.
- **iPhone Duo, inferred.** The panel sizes (3.0 × 4.4 in closed, 4.4 × 6.2 in open) put the hinge along the 4.4 in side, so the open device is landscape when held like a book. No Apple page states the hinge axis in points.
- **Fold8, verified.** A Galaxy Z Fold8 (SM-F971N, Android 17, API 37) in Samsung's Remote Test Lab reports maximum resolutions of 1248 × 1972 px for the cover and 2448 × 1848 px for the inner display, both at 420 dpi (2026-12-03). That gives 475 × 751 dp and 933 × 704 dp. Samsung's emulator-skin page lists 1828 × 2448 px, which the device contradicts. The open device is landscape by nature (unfolded body 161.4 × 123.9 mm). On the device the open display also carries One UI's taskbar along the bottom edge, and the inner camera sits at the leading edge in portrait.
- **Fold8 Ultra** (inner 2256 × 2504 px, cover 1080 × 2520 px, Wikipedia and Samsung's skin page only) is a near-square open display and a tall phone cover. It gets test sizes, not its own definitions.

## Observed on 2026-12-02

Revision `b27b44dd4`. Captures and logs are local run output under `reports/sdlc/foldable-layouts/`; the plan's task T0 selects the ones to keep as evidence.

### iOS (iPhone Duo simulator, Debug build with the iOS 27.2 SDK, production weather)

- The store builds 2.0.3 and 2.1.0 carry `DTSDKName iphoneos27.2`, so users see this edge-to-edge presentation, not the compatibility one of an iOS 26 SDK build.
- W1: the system draws the clock and the status icons in a vertical strip on the trailing side, below the outer camera, and reports that side as a safe-area inset over the window's whole height (about 80 of the 466 pt, estimated from the captures).
  - Inside the inset's column: the header (menu, title, bell, share), the floating menu, S01 (icon, search box, shortcuts, current-location action) and the O01 popup.
  - Across the full window, under the strip: the pages of S03, S04 and S05. The clock lies over hourly chart points in S03; the daily chart's last column, the air gauge and the native ad cards run under the strip; the hero is centred on the window while the header title is centred on the column.
  - The menu is therefore left of the page's centre.
- A system-style screen (Google's ad validator in the Debug build) keeps its whole content clear of the strip.
- The manual journey (`ManualUITests`) captured 13 of its screenshots and then failed at the air page's station row, with the ad validator open over the app. Saved places, alarms, settings, nationwide pages and warnings were not captured on this display.
- **Closed display, every screen (2026-12-03).** The every-screen journey (`IPadUITests`, its iPad guard off in a local build, fixture data, largest text size) captured O01, S01–S10, S02 editing, O10, O12 and O14 on the closed display. S02, S06–S09 and the popups stay inside the inset's column; only S03–S05 run under the strip.
- **Turning.** `XCUIDevice.shared.orientation` does not turn either display of the simulated device: the "landscape" captures equal the portrait ones. Device Hub's Rotate button is the way to turn it. The initial runs did not capture W2.
- **W3 (open, landscape, 951 × 669 pt), partly observed (2026-12-03).** Device Hub's pose buttons (Closed, Partially Open, Open) work when driven through macOS Accessibility, and `simctl io screenshot --display=primary-1` captures the inner display. Opening puts the app on the inner display in landscape with the status strip still on the trailing side. S01, its popup O01, the header and the menu follow the inset's column; S03 is laid out across the full window, as on the closed display.
- **W5 (half folded), partly observed.** In the Partially Open pose O01 and Google's consent explainer stay at the window's centre, which is where the fold is. The simulator's framebuffer does not draw the fold.
- **Coverage on 2026-12-03:** the initial runs omitted the other screens in W3 and W5, and W2, W4, W6 and W7. Four runs on 2026-12-03 ran with the device closed, because the Mac's screen had locked and Device Hub had no window to press. `XCUIScreen.main` is the outer display, so UI tests cannot capture the inner one themselves.

#### I2 verification on 2026-12-04

At I2 commit `3b6a123cf` on the iOS 27.2 Duo simulator (24B91016s), Device Hub’s Partially Open pose reported the following window-local SwiftUI division. The app hosted its normal shell with fixture data and a filled test banner. The hosted test measured the four tab targets, banner and popup against the division.

| Device Hub pose | Window and system insets (pt) | Reserved division (pt) | Observed layout |
| --- | --- | --- | --- |
| W5 book | 951 × 669, trailing 84, bottom 34 | x = 455.5–495.5 | Two tabs per pane, all 48 pt tall. The 339 × 56 banner starts at x = 511.67. The 250 pt popup starts at x = 556.33. [Menu and banner](../docs/evidence/tasks/issue-3280/duo-book-menu.png) |
| W6 tabletop | 669 × 951, top 82, bottom 34 | y = 455.5–495.5 | All four tabs, the 600 × 56 banner (y = 789) and the popup (y = 630) fit below the fold. [Popup](../docs/evidence/tasks/issue-3280/duo-tabletop-popup.png) |

A Korean `xxxLarge` fixture journey captured 18 states per pose across W1–W6, including S01–S12, dialogs O01/O10/O12/O14, edit mode and the expanded chart. The W5/W6 run also checked the start field and first shortcut, tabs, dialogs and nationwide maps against the live division. At W6, the initial S10 run put the bottom of a city label at y = 474.3 inside the fold. Measuring the full labeled map before scaling brought the map within the upper pane on the repeat run. [Corrected S10 capture](../docs/evidence/tasks/issue-3280/duo-tabletop-weather-map.png)

The fit checks use `LiveFoldDivisionTests.liveWindowAvoidsItsReportedDivision` with `TEST_RUNNER_TW_FOLD_POSE=W5` or `W6`. In a separate W7 Device Hub session, TodayWeather displayed the hourly forecast beside Files on the inner display and switched to the daily forecast with Files still present. The banner here used fixture fill. The Xcode 26.6 GitHub workflows exercise injected divisions. The live system read requires a build with the iOS 27.1+ APIs and a compatible runtime. The FD cases below retain their specified inputs for repeatable cross-platform checks.

### Android (emulator `tw_api36_fold`, display overridden to 2448 × 1848 and 1248 × 1972 px at 420 dpi, debug build, production weather)

- W1, W3, W4: every screen is one column stretched to the window width. Nothing is cut and no text is ellipsized.
- W2: the page viewport is about 300 dp tall. The hourly chart is cut by the bottom area on opening; S10's map runs below the viewport.
- W3: S02's row spreads name, icon, temperature and bell across 933 dp. S06–S08 rows put the value at the far edge. S10's map is small and left of centre. S03's detail list is a narrow centred column.
- W5: the half-opened device state changes nothing, because the app reads no fold state (no `FoldingFeature`, `WindowSizeClass` or `NavigationRail` in `android/`). The centre line passes through the hero temperature (764–1327 px of 2448), the header's title and search glyph, and every centred popup. It falls in the 5 px gap between the menu's second and third tab.
- No banner appeared in these runs, so the banner's position at these sizes is not observed.

### Android (Galaxy Z Fold8 SM-F971N in Samsung's Remote Test Lab, 2026-12-03, store build 2.1.0 (201001), production weather, English device)

This build has the full-width tab bar; the rounded menu of #3270 is not in it.

- W1 and W3 match the emulator: one stretched column, nothing cut. Hourly, Daily, Air and Saved Places were captured in both states, with filled native ad cards.
- **Continuity holds.** Unfolding keeps the Hourly tab and the place; turning the device keeps an open exit dialog. No start page and no exit.
- W3 and W4 carry One UI's taskbar under the app's tab bar, which shortens the page by its height.
- **W5 (half folded, fold vertical):** the fold line passes through the header title, between the hero's temperature and its icon, through both summary lines and between the second and third tab. The exit dialog (O15) lies on the fold with Cancel on one side and OK on the other.
- **W6 (half folded, fold horizontal):** the same dialog lies across the fold; the fold crosses the hourly chart's header row. The inner camera shows as a dot at the leading edge beside the hero.
- **W2 (cover, landscape):** the app turns to landscape although the launcher does not. The navigation bar is at the side, the page starts after the camera cutout, and the hourly chart is cut by the tab bar.

### WebApp (production, browser window set to the four sizes, `/place/seoul` only)

- 951 × 669: fixed sidebar of 205 px and a content pane of 746 px. 669 × 951, 466 × 678 and 678 × 466: one column with the navigation in a drawer. No horizontal overflow.
- The weather, air, locations, nationwide and settings pages were not observed. `web/src/style.css` has breakpoints at 768, 900, 1024, 1190, 1440 and 1600 px and no viewport-segment or posture query.

## Layouts to review

Priority: **A** a defect a user meets in an ordinary state; **B** correct but poor use of the display; **C** check only.

| Surface | iOS | Android | WebApp | What to review | Priority |
| --- | --- | --- | --- | --- | --- |
| X1 shell: header, floating menu, bottom area | `Shell/ShellView.swift`, `BottomAreaView.swift`, `TWDomain/Shell/BottomArea.swift` | `ui/shell/Shell.kt`, `FloatingStack.kt`, `PageViewport.kt`, `core-domain/.../shell/BottomArea.kt` | `App.tsx` sidebar and drawer, `style.css` | Insets on each side, the status strip (iOS W1, W2), the division (W5, W6), navigation on W3 | A |
| O19 banner strip | `Ads/AdMobBanner.swift`, `Shell/BottomAreaView.swift`, `TWDomain/Shell/BannerLoadDecision.swift` | `ads/AdMobBanner.kt`, `ads/TwAds.kt`, `core-domain/.../shell/BannerDecision.kt`, `BottomArea.kt` | — (in-feed ads are #3277; `web/src/ads/AdSlot.tsx` checked for no overflow at the four sizes in the fixture-ads suite) | Width from the content column, position at a division, omission in W2 (BA-7) | A |
| S03 hourly | `Weather/WeatherPageView.swift`, `Weather/WeatherScreens.swift` | `ui/forecast/WeatherPage.kt` | `Weather.tsx` | Hero and chart under the strip (iOS W1); W2 height; hero across the division; W3 width | A |
| S04 daily | same | same | `Weather.tsx` | As S03; 15 day columns fit W3 without scrolling | A |
| S05 air | `Air/AirPageView.swift`, `Air/AirChartView.swift`, `Weather/WeatherScreens.swift` | `ui/air/AirScreen.kt` | `Weather.tsx`, `air.ts` | Gauge and pollutant cells at W3; grade text across the division | A |
| Dialogs O01–O15, X2–X5 | `Shell/ShellView.swift` (`IonicPopupView`) | `ui/shell/Popup.kt`, `ui/start/LocationPopups.kt` | `ConfirmDialog.tsx` | Centred popups lie on the division in W5 and W6 | A |
| S01 start | `Start/StartView.swift` | `ui/start/StartScreen.kt` | `/start` (`App.tsx`) | Shortcut count by height (6, 11, 17, 26) in W2 and W3; the current-location action reachable in W2 | B |
| S02 saved places | `Places/PlacesView.swift`, `Places/PlacesScreens.swift` | `ui/places/PlacesTab.kt` | `/locations` (`App.tsx`, `AdSlot.tsx`) | Row spread at W3; search field and keyboard in W2 and W6 | B |
| S06 menu, S07 units, S08 choices | `Settings/SettingsPages.swift` | `ui/settings/SettingsPages.kt` | `/settings/*` (`App.tsx`) | Row width at W3 | B |
| S09 alarms, O14 time picker | `Alarms/AlarmsView.swift` | `ui/alarms/AlarmsScreen.kt` | `Notifications.tsx` | Picker and Save and Cancel bar in W2; picker at a division | B |
| S10, S11 nationwide maps | `Nation/NationPageView.swift` | `ui/nation/NationScreens.kt` | `/nation/:kind` (`App.tsx`) | Map cut in W2 (Android); map size and centring in W3; labels across the division | A |
| S12 warnings | `Nation/NationPageView.swift` | `ui/nation/NationScreens.kt` | `/warnings` (`App.tsx`) | Card width at W3 | C |
| O16 share sheet, O17 loading | `Share/WeatherShare.swift`, `Start/StartView.swift` (`IonicLoadingView`), `Nation/NationPageView.swift` (`IonicLoading`) | system chooser, `ui/nation/NationScreens.kt` | — | Anchor of the share popover on the inner display; overlay centring | C |
| X8 themes | all pages | all pages | — | Photo hero image crop at W3; backgrounds under the status strip | C |
| X9 text size | fit suites | fit suites | — | Largest text size in W2 | C |
| Launch image | `LaunchScreen.storyboard` | splash | — | Shape on both displays | C |
| Home-screen widgets | `WeatherWidget/` (small, medium) | `widget/` (four providers, resizable) | — | Sizes on the cover and the open display; the iPhone Duo's new `systemExtraLargePortrait` family is optional | C |
| Continuity | scene and state | activity and saved state | router and state | Tab, place, scroll anchor, popup and typed text across open, close and turn | A |

## Shared rules

| ID | Rule |
| --- | --- |
| FR-1 | Layout follows the window's width and height, its insets and the reported fold. No code path names a device model or a fixed screen size. |
| FR-2 | **Content column.** Page content, the header, the menu and the banner are laid out in the window minus the insets of each side taken separately. On the iPhone Duo's closed display this excludes the status strip. Backgrounds (page colour, photo hero) may extend under the strip. |
| FR-3 | **Division.** While the platform reports a separating fold (iOS: a reserved region of kind division; Android: `FoldingFeature.isSeparating`; web: two viewport segments), no popup, banner, menu tab, header control or line of non-scrolling text lies across it. A scrolling page may pass under it; a full-width row may cross it when its text and controls sit on either side. |
| FR-4 | **Popups at a division.** A centred popup moves to the centre of one side: the trailing half in W5, the bottom half in W6. Its size rules do not change. |
| FR-5 | **Menu and banner at a division.** In W5 the four tabs sit two on each side of the division, with the division's width between them. The banner sits in the trailing half at that half's column width (D3). In W6 the menu and banner are already in the bottom half and do not move. |
| FR-6 | **Short windows (W2).** The banner is omitted by the existing 360 pt/dp viewport rule (BA-7). Every page's first viewport shows a complete block (the hero), and each action of the page is reachable by scrolling. A map scales to the viewport's height or scrolls. |
| FR-7 | **Continuity.** Opening, closing and turning the device keep the selected tab and place, the scroll position by content anchor (the same card at the top), an open popup, the menu's open state and typed search text. No request is repeated because of the change alone. |
| FR-8 | **Small adjustments.** A fold or a turn moves only what FR-2 to FR-5 require. Controls keep their order and relative position. |
| FR-9 | **Targets and text.** Touch targets stay at least 48 × 48 pt/dp and the existing fit oracle (no cut or ellipsized text, bars inside the safe area) holds in W1–W7. |
| FR-10 | *Phase 2.* **Two panes on W3.** At a width of 840 pt/dp or more with a height of 600 or more, a page shows a primary and a secondary pane of equal width, one on each side of the centre, so W5 needs no further change. |
| FR-11 | *Phase 2.* **Side navigation on W3.** The four destinations move to a vertical rail on the edge the platform uses (iOS: the side of the system's vertical controls; Android: the start edge). The header stays at the top. |

## FoldDivision geometry contract and cases (P1)

Both platforms implement the same pure layout model `FoldDivision` (`ios/Core/Sources/TWDomain/Shell/FoldDivision.swift` and `android/core-domain/src/main/kotlin/net/wizardfactory/todayweather/core/domain/shell/FoldDivision.kt`) beside `BottomArea`. All coordinates are in logical window units (pt on iOS, dp on Android), measured leading→trailing along `x` and top→bottom along `y`. Platform adapters normalize physical RTL coordinates **once** at the boundary before calling `FoldDivision`: iOS SwiftUI reads `ReservedRegion`s with `layoutDirectionBehavior: .mirrors`, and UIKit/Android physical rects call the shared pure helper `FoldDivision.normalizeHorizontal(start, end, windowWidth, isRTL)` (returning `(windowWidth - end, windowWidth - start)` when `isRTL == true`, else `(start, end)`).

- **Inputs:** `windowWidth`, `windowHeight`, separate insets (`top`, `bottom`, `leading`, `trailing`), an optional already-normalized logical raw division (`axis`: `.vertical` | `.horizontal`, `start`, `end`, `separating`: Bool), and `bannerPolicy` (`D3`: `.trailingHalf` | `.omit`). `FoldDivision` takes no `isRTL` flag.
- **Content column (FR-2):** Initial content bounds are `contentLeading = leading`, `contentTrailing = windowWidth - trailing`, `contentTop = top`, `contentBottom = windowHeight - bottom`.
- **Exclusion band:** `foldClearance = 8` (minimum clearance per side of a zero-width crease). When a separating raw division is present, let `rawWidth = max(0, end - start)` and `pad = rawWidth >= 2 * foldClearance ? 0 : foldClearance - rawWidth / 2`, where `axisLength` is `windowWidth` for `.vertical` and `windowHeight` for `.horizontal`. Then `effStart = max(0, start - pad)` and `effEnd = min(axisLength, end + pad)`. This gives 16 pt/dp total clearance around a zero-width Android `FoldingFeature` crease while avoiding double-padding an iOS `ReservedRegion` whose `frame` already includes Apple's `margins`.
- **Boundary classification (FR-2, FR-3):**
  0. **Absent or non-separating:** If no raw division is present or `separating == false`, return `.none` immediately with `[contentStart, contentEnd]` unchanged (flat hinges never trim content).
  1. **Outside** (`separating == true` and `effEnd <= contentStart || effStart >= contentEnd`): resolves to `.none` with `[contentStart, contentEnd]` unchanged.
  2. **Edge overlap** (`separating == true`, overlaps one edge of `[contentStart, contentEnd]` or covers the whole span): resolves to `.none` and trims the overlapped edge (`contentStart = max(contentStart, effEnd)` when `effStart <= contentStart && effEnd < contentEnd`, `contentEnd = min(contentEnd, effStart)` when `contentStart < effStart && effEnd >= contentEnd`, or empty when `effStart <= contentStart && effEnd >= contentEnd`) so no control enters the exclusion band.
  3. **Strictly dividing** (`separating == true && effStart > contentStart && effEnd < contentEnd`): active `.vertical` (W5) or `.horizontal` (W6) division splitting the content span into two panes.
- **Panes:**
  - `.vertical` (W5): `leadingPane = [contentLeading, effStart]` (width `L = effStart - contentLeading`) and `trailingPane = [effEnd, contentTrailing]` (width `R = contentTrailing - effEnd`). Because iPhone Duo keeps its trailing status strip on the inner display (`951 × 669`, `trailing ≈ 80`, division `≈ 460..491`), its W5 panes are **asymmetric** (`L ≈ 460 pt`, `R ≈ 380 pt`), whereas Fold8 W5 (`933 × 704`, crease `466.5`) is symmetric (`L = 458.5 dp`, `R = 458.5 dp`).
  - `.horizontal` (W6): `topPane = [contentTop, effStart]` (height `T = effStart - contentTop`) and `bottomPane = [effEnd, contentBottom]` (height `B = contentBottom - effEnd`).
- **Derived placements:**
  - **Popup (FR-4):** Takes caller `preferredWidth` (default `250`, e.g. `300` for Android `PollenDialog`) and `widthFraction` (default `1.0`, e.g. `0.9` for `PollenDialog`), with outer margin `16` (`minPane = preferredWidth + 32`). In W5, centre in `trailingPane` if `R >= minPane`, else in the wider pane (`trailingPane` on `L == R` tie); popup width is `min(preferredWidth, min(paneWidth * widthFraction, max(0, paneWidth - 32)))`. In W6, centre in `bottomPane` if `B >= 200`, else in the taller pane (`bottomPane` on `T == B` tie); popup width uses the same formula and max height is `max(0, paneHeight - 24)` (internal scroll).
  - **Menu (FR-5, FR-9):** In `.none` or W6, one 4-tab pill centred in the (trimmed) content column (existing `BottomArea`). In W5, split into two 2-tab groups (`groupMax = 296`), anchored adjacent to the exclusion band (`[effStart - groupW, effStart]` and `[effEnd, effEnd + groupW]`), relaxing each outer `16` margin down to `0` only as needed to clear the lower bound:
    - On iOS (points): `groupLeast = 2 * 48 + 2 + 2 * 4 = 106 pt`. Split requires `L >= 106 && R >= 106`; when split holds, `groupW = min(296, max(106, L - 16), max(106, R - 16))`.
    - On Android (pixels at `density`): `groupLeastPx(density) = 2 * ceil(48 * density - EPSILON) + round(2 * density) + 2 * round(4 * density)` (matching `BottomArea.menuLeastPx(density)`, e.g. `279 px` at 420 dpi, not `106 * 2.625 = 278 px`), `groupMaxPx(density) = round(296 * density)`, `marginPx(density) = round(16 * density)`, `paneLPx = floor(L * density)`, `paneRPx = floor(R * density)`. Split requires `paneLPx >= groupLeastPx && paneRPx >= groupLeastPx`; when split holds, final placed width is computed directly in pixels as `groupWPx = min(groupMaxPx, max(groupLeastPx, paneLPx - marginPx), max(groupLeastPx, paneRPx - marginPx))` (`groupWPx / density` dp so pixel rounding never drops below `groupLeastPx`).
    - When the split threshold is not met, fall back to an unsplit 4-tab pill inside the wider pane (`trailingPane` on `L == R` tie).
  - **Banner (FR-5, D3, BA-7):** `FoldDivision` outputs the candidate strip width; `BottomArea.plan` owns the BA-7 viewport height gate (`viewport >= 360`) using measured `menuBlock`, adaptive `bannerHeight` and `insets`. In `.none` or W6, candidate width follows `BottomArea` across the trimmed content column. In W5 with `D3 = .trailingHalf`, candidate width is `floor(min(600, R - 32))`, centred in `trailingPane`, or `nil` when `< 320`; with `D3 = .omit`, candidate is always `nil` in W5.
  - **Header title band (FR-3):** In W5, confine the title plus leading/search accessories to `[contentLeading + leadingReserved, effStart - 8]` so centred titles never straddle the fold, keeping trailing header actions in `[effEnd + 8, contentTrailing]`.
  - **Primary / secondary page panes (FR-3):** W5 -> `leadingPane` / `trailingPane`; W6 -> `topPane` / `bottomPane`.

Both `TWDomain` and `core-domain` test tables implement `FD-01` through `FD-16` verbatim:

| Case | Inputs (pt/dp) | Expected `FoldDivision` output |
| --- | --- | --- |
| FD-01 | `466 × 678`, `trailing = 80`, no division (Duo W1) | `content = [0, 386]`, `division = none`, unsplit menu centred in `[0, 386]`, banner width `354`, popup centred at `x = 193` |
| FD-02 | `933 × 704`, `top = 24, bottom = 56`, vertical `start = end = 466.5`, `separating = false` | Early exit before boundary classification: `division = none`, `content = [0, 933]`, unsplit `600` menu, centred popup and header |
| FD-03 | (a) Outside: `951 × 669`, `trailing = 80`, `start = 890, end = 900, separating = true`; (b) Edge overlap: `951 × 669`, `trailing = 80`, `start = 865, end = 880, separating = true`; (c) W7 window-edge crease: `460 × 704`, `start = end = 466.5` (`separating = true` vs `false`) | (a) `eff = [887, 903]`, `division = none`, `content = [0, 871]`; (b) `eff = [864.5, 880.5]`, trims trailing edge → `content = [0, 864.5]`, `division = none`, zero overlap with `[864.5, 880.5]`; (c) `separating = true` produces `eff = [458.5, 460]` (`division = none`, trimmed `content = [0, 458.5]`); `separating = false` returns `division = none`, unchanged `content = [0, 460]` |
| FD-04 | `933 × 704`, `top = 24, bottom = 56`, vertical `start = end = 466.5`, `separating = true` (Fold8 W5) | `eff = [458.5, 474.5]`, `leadingPane = [0, 458.5]` (`L = 458.5`), `trailingPane = [474.5, 933]` (`R = 458.5`) |
| FD-05 | `951 × 669`, `bottom = 21, trailing = 80`, vertical `start = 460, end = 491`, `separating = true` (Duo W5) | No extra pad (`31 >= 16`): `eff = [460, 491]`, asymmetric `L = 460`, `R = 380` |
| FD-06 | `933 × 704`, vertical `start = 463.5, end = 469.5`, `separating = true` | Narrow hinge (`6 < 16`) padded symmetrically: `eff = [458.5, 474.5]`, `L = 458.5`, `R = 458.5` |
| FD-07 | `704 × 933`, `top = 24, bottom = 56`, horizontal `start = end = 466.5`, `separating = true` (Fold8 W6) | `eff = [458.5, 474.5]`, `T = 434.5`, `B = 402.5`; menu and banner stay unsplit in bottom half |
| FD-08 | FD-04 (`L = 458.5, R = 458.5`), menu | Two `296` groups `[162.5, 458.5]` and `[474.5, 770.5]`, each tab `>= 48`, zero overlap with `[458.5, 474.5]` |
| FD-09 | FD-05 (`L = 460, R = 380`), menu | Two equal `296` groups `[164, 460]` and `[491, 787]`, inside `[0, 871]`, zero overlap with division or status strip |
| FD-10 | (a) `506 × 700`, `start = end = 408, separating = true` (`L = 400, R = 90`); (b) Android `420 dpi` (`2.625 px/dp`), `L = 400 dp`, `R = 278 px` (`105.90 dp`) vs `R = 279 px` (`106.29 dp`), `separating = true` | (a) Unsplit 4-tab menu in `leadingPane` `[0, 400]`; (b) `278 px` stays unsplit (`< groupLeastPx = 279`); `279 px` splits with final placed `groupWPx == 279 px` (`279 / 2.625 dp`, not `106 dp → 278 px`) and every tab `>= 126 px` |
| FD-11 | FD-04 (`R = 458.5`), banner (`D3 = .trailingHalf`) | Trailing-pane candidate banner width `426`, centred in `[474.5, 933]`, zero overlap with division |
| FD-12 | FD-05 (`R = 380`), banner (`D3 = .trailingHalf`) | Trailing-pane candidate banner width `348`, centred in `[491, 871]`, zero overlap with division or status strip |
| FD-13 | `700 × 670` (`R = 340` → `308 < 320`); `D3 = .omit`; BA-7 gate on `R = 380` with `menuBlock = 72, banner = 56, top = 24, bottom = 56, height = 567` vs `568` | `FoldDivision` returns `nil` for `R = 340` and `D3 = .omit`; `BottomArea.plan` returns `slot = nil` at `viewport = 359` (`height = 567`) and keeps slot at `viewport = 360` (`height = 568`) |
| FD-14 | W5 popup: (a) FD-05 standard `(250, 1.0)` vs `PollenDialog (300, 0.9)`; (b) `L = 450, R = 200` `(250, 1.0)`; (c) `L = 220, R = 220` `(250, 1.0)` | (a) Both fit `trailingPane` (`380 >= 282, 332`) with widths `250` and `300`; (b) moves to `leadingPane` (`250`); (c) tie selects `trailingPane`, width clamped to `188` |
| FD-15 | W6 popup: (a) FD-07 (`B = 402.5 >= 200`); (b) `T = 400, B = 180`; (c) `T = 180, B = 180` | (a) `bottomPane`; (b) moves to `topPane`; (c) tie selects `bottomPane`; max height `paneHeight - 24`, zero overlap with division |
| FD-16 | W5 header title band (`leadingReserved = 48`): FD-04 / FD-05 LTR, and RTL boundary + core on `506 × 700` (physical `start = end = 408, separating = true, isRTL = true`) | LTR: `[48, 450.5]` (Fold8) and `[48, 452]` (Duo); adapter `normalizeHorizontal(408, 408, windowWidth: 506, isRTL: true) == (98, 98)`, then logical `FoldDivision` (`[98, 98], separating = true`) gives `eff = [90, 106]`, `leadingPane = [0, 90]`, `trailingPane = [106, 506]`, logical title band `[48, 82]` |

## Screen definitions

"As phone" means the layout of a phone window of that width. Each cell is the target; today's difference is in [Observed](#observed-on-2026-12-02).

### X1 shell, banner and dialogs

| Element | W1 | W2 | W3, W4 | W5, W6 | Phase 2 (W3) |
| --- | --- | --- | --- | --- | --- |
| Header | In the content column (FR-2); title centred in the column | Same | Same | W5: the title and search control clear the division by the smallest shift to the leading side | Unchanged |
| Menu | As phone, centred in the content column, at most 600 wide | Same | Same | W5: two tabs on each side (FR-5). W6: unchanged | Rail (FR-11) |
| Banner | Strip above the menu, at the column's width | Omitted (FR-6) | Strip above the menu, at most 600 wide | W5: trailing half (D3). W6: unchanged | In the secondary pane's column |
| Page column | Window minus insets (FR-2) | Same | Same | Scrolls under the division (FR-3) | Two panes (FR-10) |
| Dialogs O01–O15, X2–X5 | Centred | Centred, scrolling inside when taller than the window | Centred | One side (FR-4) | Unchanged |

### Pages

| ID | W1 | W2 | W3, W4 | W5, W6 | Phase 2 (W3) |
| --- | --- | --- | --- | --- | --- |
| S01 start | As phone; shortcut count by the window height | Six shortcuts; the current-location action reachable by scrolling | Count by height; the search box at most 600 wide, centred | W5: the icon, search box and current-location action in the leading half, shortcuts in the trailing half. W6: unchanged | Same as W5 |
| S02 saved places | As phone | As phone; with the keyboard open the list keeps at least one row visible | Rows at most 600 wide, centred | W5: rows cross the division with the name on the leading side and temperature and bell on the trailing side. W6: with the keyboard, the field stays in the top half | Two columns of rows |
| S03 hourly | Hero and chart in the content column | Hero complete in the first viewport, chart reached by scrolling | Hero centred in the content column; chart at the content-column width (backgrounds extend across the window per FR-2) | W5: the hero block (temperature, icon, summary lines) sits in the leading half; the chart scrolls under the division. W6: unchanged | Primary: hero and hourly chart. Secondary: air forecast and detail cards |
| S04 daily | As S03 | As S03 | As S03 | As S03 | Primary: hero and daily chart. Secondary: air outlook and three-day details |
| S05 air | As phone | Grade block complete in the first viewport | Gauge and hourly bars at the content-column width (backgrounds extend across the window per FR-2); pollutant cells in one row when they fit | W5: the grade block in the leading half; gauge labels and cells do not straddle the division | Primary: grade, advice, gauge and hourly bars. Secondary: outlook, pollutant cells, stations |
| S06 menu, S07 units, S08 choices | As phone | As phone | Rows at most 600 wide, centred | W5: rows cross the division, label on the leading side and value on the trailing side | S06 in the primary pane, the opened S07 or S08 in the secondary pane |
| S09 alarms | As phone | Save and Cancel reachable; O14 scrolls inside | Rows at most 600 wide | W5: rows as S06; O14 on one side (FR-4) | Unchanged |
| S10, S11 nationwide | As phone | The whole map visible or scrollable (FR-6) | Map scaled to the shorter side and centred; the mode bar at most 600 wide | W5: the map in the leading half, scaled to it; the mode bar's segments do not straddle the division. W6: the map in the top half | Primary: map. Secondary: the mode bar and a legend |
| S12 warnings | As phone | As phone | Cards at most 600 wide, centred | W5: cards in the leading half | Two columns of cards |

### Other surfaces

| Surface | Definition |
| --- | --- |
| O16 share sheet | Anchored to the tapped share button on the open display, as on an iPad |
| O17 loading | The overlay is centred in the content column; at a division it follows FR-4 |
| Launch image | Fills both displays without distortion; the icon stays clear of the status strip and the division |
| Widgets | The existing families and sizes render without cut text on the cover and the open display. No new family in this issue |
| WebApp | At 951 × 669 the sidebar layout, otherwise the drawer layout (`playwright.config.ts`, `web/src/App.tsx`, `Weather.tsx`, `ConfirmDialog.tsx`, `ads/AdSlot.tsx`). Both the ad-free and fixture-ads e2e suites check zero horizontal overflow at the four sizes; ad policy itself remains #3277. `web/src/style.css` implements `@media (horizontal-viewport-segments: 2)` and `(vertical-viewport-segments: 2)` rules (using `env(viewport-segment-*)`) so `ConfirmDialog`, header controls and the sidebar edge clear reported segment boundaries without requiring Safari's feature flag |

## Decisions for AK

| ID | Question | Options | Decision |
| --- | --- | --- | --- |
| D1 | How far does this issue go? | (a) Phase 1: correctness on both devices (FR-1 to FR-9). (b) Phase 1 and Phase 2: two panes and side navigation on the open display (FR-10, FR-11) | **Settled: (a)** (AK, 2026-12-03). Decide (b) after Phase 1's captures and the share of sessions on foldables (plan T0) |
| D2 | iPhone Duo closed display: where is the menu? | (a) Keep the floating bottom menu, inside the content column. (b) Move the four tabs into a vertical strip on the side, as the system does for standard tab bars | **Settled: (a)** (AK, 2026-12-03). The HIG's vertical layout is automatic for standard bars only; (a) keeps one menu on both platforms. Revisit with FR-11 |
| D3 | Half folded like a book (W5): where is the banner? | (a) Trailing half, at that half's width. (b) No banner while half folded | **Settled: (a)** (AK, 2026-12-03), if the anchored adaptive size for about 348 pt on Duo and 426 dp on Fold8 fills (omitted below 320 pt/dp); otherwise (b) |
| D4 | Is the WebApp part of this issue? | (a) Checks and fixes at the four sizes. (b) Separate issue | **Settled: (a)** (AK, 2026-12-03) |

## Acceptance

| ID | Criterion |
| --- | --- |
| AC1 | iOS: in W1–W6 on the iPhone Duo simulator, no tappable control, popup, banner or line of non-scrolling page text lies inside a reserved region, on every screen S01–S12 and the dialogs of the table above |
| AC2 | Android: with a separating `FoldingFeature`, vertical and horizontal, at the Fold8 open size, the same holds for the fold bounds; the fit oracle passes at the Fold8 open and cover sizes in both orientations and at the Fold8 Ultra sizes |
| AC3 | Both: FR-7 holds across open, close and turn on each main tab, in a device test |
| AC4 | W2: every page shows a complete first block and reaches each of its actions; the banner is omitted |
| AC5 | WebApp: the e2e suite passes at the four sizes with no horizontal overflow, and with two reported viewport segments (`horizontal-viewport-segments: 2` and `vertical-viewport-segments: 2`) no dialog (`ConfirmDialog`), header control or sidebar edge intersects the segment boundary |
| AC6 | The Fold8 sizes in dp are recorded from a Samsung device or skin and the table of window states is corrected (done 2026-12-03: 475 × 751 and 933 × 704 dp at 420 dpi) |
| AC7 | The iOS and Android manuals show the closed and the open state with actual screenshots |

## Not in scope

Cordova builds; server changes; a new widget family; the WebApp's in-feed ads (#3277); a layout particular to one device model.
