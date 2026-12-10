# Issue #3395 captures: iOS tab labels that never wrap

AK decided on 2026-12-09 that a tab label that would wrap uses its short label, and that the tabs show their glyphs only when a short label would also wrap. One form applies to all four tabs. The German Locations label is now "Favoriten".

- **Before:** `96984557b` (merged into `master` via #3387). Each label wraps onto as many lines as it needs, and iOS breaks words without a hyphen. German at the default size shows "Niederlassun / gen". At accessibility2 it shows "Nieder / lassun / gen", "Stündl / ich" and "Täglic / h", and English shows "Locati / ons".
- **After:** branch `feat/3395-ios-tab-labels` (`after-se-*.png` captured directly from commit `44d23583eb6be99d40f467cb11c15f21523d3d65`). Later on 2026-12-10, AK requested tightening the banner-to-tab-bar gap from 8 pt to 4 pt and lowering the floating tab bar on Face ID portrait windows to 21 pt from the bottom edge (keeping 8 pt on iPhone SE); the tab-label forms on iPhone SE are unchanged, while the earlier `after-se-*.png` screenshots were not recaptured for the 4 pt gap tweak. The capture test is `BottomAreaCaptureTests.captureTabLabels`.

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

At each "after" capture on commit `44d23583eb6be99d40f467cb11c15f21523d3d65`, the test logged `CAPTURE-FORM` with the form actually drawn on the captured menu (`drawn` from `TabLabelProbe.measures.form`), `TabLabelMetrics.form` across every text size from `large` to `accessibility5` (`forms`), and the tabs' `accessibilityLabel` values (`labels`, VoiceOver keeps the full labels in every form):

- en-US (`drawn=full` at `large`, `drawn=short` at `accessibility2`): `large` to `xxxLarge` = `full`, `accessibility1` and `accessibility2` = `short`, `accessibility3` to `accessibility5` = `none` (glyphs only). Labels: `["Locations", "Hourly", "Daily", "AQI"]`.
- de-DE (`drawn=full` at `large`, `drawn=short` at `accessibility2`, `drawn=none` at `accessibility5`): `large` to `xxxLarge` = `full`, `accessibility1` to `accessibility3` = `short`, `accessibility4` and `accessibility5` = `none` (glyphs only). Labels: `["Favoriten", "Stündlich", "Täglich", "AQI"]`.

The app limits the menu's text below the accessibility sizes to large (`CordovaChromeTextSize`), so xLarge to xxxLarge draw it as large does.
