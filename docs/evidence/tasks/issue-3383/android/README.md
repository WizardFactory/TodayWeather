# Issue #3383 captures (Android): no banner on a page without the tab menu

These captures were taken on 2026-12-08, after AK's decision of the same day that the banner shows only on screens that show the tab menu ([spec](../../../../../specs/issue-3246.md#bottom-area) BA-6). They come from two builds on branch `feat/3383-android-no-banner-over-tabs`:

- **Before:** built from `7a74ab4b3`. Its app code is that of `eab14c96b`; the commit changes tests only.
- **After:** built from `5a82495fa`, the fix.

Both are debug builds with the Firebase configuration. Each serves Google's adaptive banner test unit (`ca-app-pub-3940256099942544/9214589741`) through the Google Mobile Ads SDK and the app's real UMP flow.

**Device.** One task-owned API 36 emulator: a Pixel 8 AVD with the `google_apis` arm64 image (1080×2400 px, 420 dpi, gesture navigation), headless and online. The system language is English, so the app's texts are English. The saved place is 서울.

**Seeding the state.** `AdsDeviceTest#theRemoteSwitchesSelectTheAnchoredBanner` (`-e ads online -e adFormats banner`) set up each run. It closes the start choice, seeds the saved place and walks the four tabs. `FixedRemoteConfig` (androidTest) fixes the Remote Config values. In the after build, the same test also opens the units page from the side menu. There it asserts that no banner and no strip exist, and after Android back that the banner shows again. The before build fails that assertion.

**The warnings page.** After the seeding, the app was opened from the launcher. The warnings page was opened with the link `https://link.todayweather.ai/warnings` while the app ran. It is the same page over the tabs that the side menu's 특보 row opens. That row is shown only for region KR, and the emulator's region is not KR. The page is empty: this build has no weather server (`TW_SERVER_URL` is a private input left unset), so it has no warnings to list. A capture with warning text would need that private input, warnings in effect at capture time and a Korean region; it was not made.

**Image processing.** Every image is a whole-screen capture with the status bar and the navigation bar, downscaled to at most 900 px with `sips -Z 900`. The warnings captures use `adb exec-out screencap`; the settings capture uses the test's `UiAutomation.takeScreenshot`. The status bar is taller in the after captures. The release device suite ran on the emulator between the two runs. The difference does not touch the bottom area.

| File | Build | What it shows |
| --- | --- | --- |
| `before-warnings.png` | before | The warnings page over the tabs with the test banner below it, where the menu would be: the page ends at the strip's top and has no menu under it. |
| `after-warnings.png` | after | The same page with no banner and no strip. The page runs down to the navigation bar's inset and ends there at its hairline. |
| `after-warnings-closed.png` | after | Hourly after the page's back arrow: the banner shows again above the menu, with no other input. |
| `after-settings.png` | after | The units page from the side menu: no banner and no strip. The page ends at the navigation bar's inset. |
