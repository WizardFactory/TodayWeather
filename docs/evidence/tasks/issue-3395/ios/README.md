# Issue #3395 captures: iOS tab labels that never wrap

AK decided on 2026-12-09 that a tab label that would wrap uses its short label, and that the tabs show their glyphs only when a short label would also wrap. One form applies to all four tabs. The German Locations label is now "Favoriten".

- **Before:** `96984557b` (merged into `master` via #3387). Each label wraps onto as many lines as it needs, and iOS breaks words without a hyphen. German at the default size shows "Niederlassun / gen". At accessibility2 it shows "Nieder / lassun / gen", "Stündl / ich" and "Täglic / h", and English shows "Locati / ons".
- **After:** branch `feat/3395-ios-tab-labels` (`after-se-*.png` captured at commit `d435fecab`; `TabLabelMetrics` on HEAD matches settled layout without changing pixels). The capture test is `BottomAreaCaptureTests.captureTabLabels`.

Simulator: iPhone SE (3rd generation), iOS 26.5, 375 × 667 pt at 2x, the smallest iPhone of the iOS 17 target. Its system language is ko-KR, and the app catalog comes from the fixture's language. Every image (both before and after) is a whole-screen `xcrun simctl io screenshot` taken while the test held the state, and all 9 PNGs are 750 × 1334 px, unscaled. The status bar is overridden to 9:41. The tracking answer was stored as denied in the simulator's TCC database (the method of `ios/tools/ads/run-tab-switch-check.sh`). The network was on.

Source: app-hosted tests with the app's `Monetization`, real UMP, the Google Mobile Ads SDK and Google's iOS adaptive banner demo unit. Remote Config values are fixed in the test (banner on, no delay); no Firebase console value was changed. The pages show `PlacesFixture`'s captured answers, so place names and summaries stay Korean.

- Before: a scratch test, not committed. It is the same setup as `captureTabLabels`, run on simulator `twios_longwords_se` from a separate worktree at `96984557b`.
- After: `BottomAreaCaptureTests.captureTabLabels`, run as `TEST_RUNNER_TW_BANNER_CAPTURE=1 TEST_RUNNER_TW_CAPTURE_PAUSE=6 xcodebuild … -only-testing:"TodayWeatherTests/HostedShellTests/BottomAreaCaptureTests/captureTabLabels(_:)" test-without-building` on simulator `twios_3395_se`.

Every image has Hourly selected and shows the demo banner ("Test mode" is the demo creative's own label, not app UI).

| File | Build | Locale | Text size | Menu |
| --- | --- | --- | --- | --- |
| `before-se-en-US-large-hourly.png` | before | en-US | large (default) | full labels, one line |
| `after-se-en-US-large-hourly.png` | after | en-US | large | full labels (Locations, Hourly, Daily, AQI) |
| `before-se-de-DE-large-hourly.png` | before | de-DE | large | "Niederlassun / gen" wraps mid-word |
| `after-se-de-DE-large-hourly.png` | after | de-DE | large | full labels with Favoriten |
| `before-se-en-US-accessibility2-hourly.png` | before | en-US | accessibility2 | "Locati / ons" wraps mid-word |
| `after-se-en-US-accessibility2-hourly.png` | after | en-US | accessibility2 | short labels (Places, Hourly, Daily, AQI) |
| `before-se-de-DE-accessibility2-hourly.png` | before | de-DE | accessibility2 | three labels wrap mid-word |
| `after-se-de-DE-accessibility2-hourly.png` | after | de-DE | accessibility2 | short labels (Orte, Std., Tage, AQI) |
| `after-se-de-DE-accessibility5-hourly.png` | after | de-DE | accessibility5 | glyphs only; the shortest menu |

At each "after" capture the test logged the SwiftUI-laid-out form of the captured screen (`drawn`) and `TabLabelMetrics.layout`'s SwiftUI form at every text size from `large` to `accessibility5` (`forms`), along with the tabs' accessibility labels. VoiceOver keeps the full labels in every form:

- en-US: full from large to xxxLarge; short at accessibility1 and accessibility2; glyphs only from accessibility3. Labels: Locations, Hourly, Daily, AQI.
- de-DE: full from large to xxxLarge; short from accessibility1 to accessibility3; glyphs only at accessibility4 and accessibility5. Labels: Favoriten, Stündlich, Täglich, AQI.

The app limits the menu's text below the accessibility sizes to large (`CordovaChromeTextSize`), so xLarge to xxxLarge draw it as large does.
