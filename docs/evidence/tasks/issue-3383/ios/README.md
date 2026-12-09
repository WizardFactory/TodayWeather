# Issue #3383 captures: iOS, no banner on a page that covers the tab menu

Captured on 2026-12-08 from branch `feat/3383-ios-no-banner-over-tabs`. AK decided on 2026-12-08 that the banner shows only on a screen that shows the four-tab menu; a page over the tabs (the nationwide pages, the warnings, the settings pages, the alarm page) shows none.

- **Before:** the app code of `f10e8221a` (`ios/TodayWeather/Shell/ShellView.swift` as of that commit, the head of PR #3378), built with the capture test of `203e921fe`. The strip stayed reserved and drawn over the page. The page got the stack's height only as padding at the end of its scrolled content, so mid-scroll its text ran under the floating banner and showed again below it, where no menu is.
- **After:** `203e921fe`. An open page over the tabs is one of the shell's BA-6 hiding inputs: no banner, no strip, and the page gets the window's insets.

Source: the app-hosted `PageOverTabsBannerTests.BA_6_captureTheWarningsPageWithGooglesDemoBanner` (`TEST_RUNNER_TW_BANNER_CAPTURE=1`). It runs the app's `AppLaunch` and `Monetization` with the real UMP flow and the Google Mobile Ads SDK with Google's iOS adaptive banner demo unit. The test fixes the Remote Config values (banner on, no delay); no Firebase console values were changed. Pages show a server double's captured answers: the Seoul weather, 회현동 and the KMA warnings fixture, whose text is long enough to reach the bottom of the screen. The warnings page is scrolled 220 pt into its list.

Simulator: iPhone 17 (iOS 26.5), `twios_3383_iphone17_ios265`. Every image is a whole-screen capture (`xcrun simctl io screenshot`) taken while the test held each state, downscaled to at most 900 px with `sips -Z 900`. The status bar's clock reads the capture time.

| File | Build | Screen | Banner |
| --- | --- | --- | --- |
| `before-warnings.png` | before | Warnings page (S12) over the tabs | loaded test banner floating over the page; the page's text runs under it and continues below it. The demo creative's text was mid-animation |
| `after-warnings.png` | after | Warnings page (S12), same scroll position | none; no strip, the text runs to the bottom of the screen |
| `after-warnings-closed.png` | after | Hourly tab after the page's back button, no other input | the same loaded test banner back above the menu, no new request |
| `after-settings.png` | after | Units page (S07) over the tabs | none |

The "after" run passed its expectations: the banner not shown, no banner view and no strip over either page, the SDK's banner view in no window while the warnings page showed, and the same banner view back after the close. The "before" run failed those expectations on both pages, as the old rule showed the banner there.

The tab menu's height at accessibility text sizes, changed on the same branch, has its own captures in [menu-height](menu-height/README.md).
