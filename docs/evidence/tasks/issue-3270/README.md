# Issue #3270 captures: Android floating menu and banner

Captured on 2026-12-02 from branch `feat/3270-android-floating-menu` (apps built at `1c089bb64` and `36e39d52d`), after AK's decision of 2026-12-02 that Android follows the iOS layout of #3261 (reference: the AdMob iOS app). There is no separate bottom area: the page runs the full screen height and scrolls under the translucent rounded menu (the page blurred behind it on API 31 and later), and the banner floats directly above the menu, at the menu's width, with an 8 dp non-interactive gap. These images replace the opaque bottom area of #3259, where the banner sat below the menu.

Source: `AdsDeviceTest#theRemoteSwitchesSelectTheAnchoredBanner` on a task-owned API 36 emulator (AVD `tw_prerel36`, 1080×2400 px, 420 dpi, headless with SwiftShader), online, with the Google Mobile Ads SDK, the app's real UMP flow and Google's adaptive banner test unit (`-e ads online -e adFormats banner`), or with the banner switched off (`-e adFormats off`). `FixedRemoteConfig` (androidTest) fixes the Remote Config values; no Firebase console value was changed. The app locale is Korean and the theme comes from `-e theme light|dark`. Pages show the offline Seoul corpus fixture; the test app has no weather server. At each state the test asserts the layout (the banner 8 dp above the menu at its width, the last block above the stack when scrolled to the end, the banner hidden with the keyboard).

Every image is a whole-screen capture (`UiAutomation.takeScreenshot`), with the status bar and the navigation bar. The page content behind the translucent menu is visible. Images were downscaled to at most 900 px with `sips -Z 900`. The full set, with no-banner and dark three-button variants, is listed in the task's local screenshot index.

| File | Device | Appearance | Tab | Banner | Navigation |
| --- | --- | --- | --- | --- | --- |
| `emu-light-hourly-banner.png` | API 36 phone emulator | light | Hourly | loaded test banner; the chart and the next card show through the menu | three-button |
| `emu-light-daily-banner-end.png` | API 36 phone emulator | light | Daily, scrolled to the end | loaded test banner; the last card ends above it (BA-12) | three-button |
| `emu-light-air-banner-end.png` | API 36 phone emulator | light | Air, scrolled to the end | loaded test banner; the stations end above it (BA-12) | three-button |
| `emu-light-search-banner.png` | API 36 phone emulator | light | Saved Places | loaded test banner | three-button |
| `emu-light-hourly-nobanner.png` | API 36 phone emulator | light | Hourly | none: the page runs under the menu alone (BA-10) | three-button |
| `emu-light-air-nobanner-end.png` | API 36 phone emulator | light | Air, scrolled to the end | none: the last card ends above the menu (BA-10) | three-button |
| `emu-light-search-keyboard.png` | API 36 phone emulator | light | Saved Places search | hidden by the keyboard (BA-11) | three-button |
| `emu-light-hourly-banner-gesture.png` | API 36 phone emulator | light | Hourly | loaded test banner | gesture |
| `emu-dark-air-banner-gesture.png` | API 36 phone emulator | dark | Air | loaded test banner | gesture |
| `emu-dark-daily-banner-gesture.png` | API 36 phone emulator | dark | Daily | loaded test banner | gesture |
| `emu-dark-hourly-banner-end-gesture.png` | API 36 phone emulator | dark | Hourly, scrolled to the end | loaded test banner (BA-12) | gesture |
| `emu-dark-search-keyboard-gesture.png` | API 36 phone emulator | dark | Saved Places search | hidden by the keyboard (BA-11) | gesture |
| `emu-dark-hourly-banner-3button.png` | API 36 phone emulator | dark | Hourly | loaded test banner; the three-button bar takes the dark scrim (`36e39d52d`) | three-button |
| `tablet-light-hourly-banner.png` | API 36 tablet emulator, landscape | light | Hourly | loaded test banner at the menu's 600 dp width, centered | gesture |
| `tablet-dark-daily-banner.png` | API 36 tablet emulator, landscape | dark | Daily | loaded test banner at 600 dp | gesture |
| `tablet-light-air-nobanner-end.png` | API 36 tablet emulator, landscape | light | Air, scrolled to the end | none: the stations end above the menu (BA-10) | gesture |

The dark three-button image and the tablet images were captured at `36e39d52d`, which adds the dark navigation-bar style in the dark theme; the other images come from `1c089bb64`, whose app differs only in that style. The tablet is the AVD `tw_api36_tablet` (2560×1600 px, 320 dpi, landscape); its window keeps the banner (BA-7: the viewport above the stack stays over 360 dp).
