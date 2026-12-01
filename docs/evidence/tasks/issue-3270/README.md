# Issue #3270 captures: Android floating menu and banner

Captured on 2026-12-02 from branch `feat/3270-android-floating-menu` (apps built at `1c089bb64` and `36e39d52d`), after AK's decision of 2026-12-02 that Android follows the iOS layout of #3261 (reference: the AdMob iOS app). There is no separate bottom area: the page runs the full screen height and scrolls under the translucent rounded menu (the page blurred behind it on API 31 and later), and the banner floats directly above the menu, at the menu's width, with an 8 dp non-interactive gap. These images replace the opaque bottom area of #3259, where the banner sat below the menu. The review fixes of round 1 (CODEX-3271-1..-9) change no pixel of these screens on these windows: the touch guard moved behind the ad, the request waits for the laid-out strip, and the width, height, share-sheet and navigation-style fixes concern narrow windows, height changes, the share sheet and configuration changes.

Source: `AdsDeviceTest#theRemoteSwitchesSelectTheAnchoredBanner` on task-owned API 36 emulators, online, with the Google Mobile Ads SDK, the app's real UMP flow and Google's adaptive banner test unit (`-e ads online -e adFormats banner`), or with the banner switched off (`-e adFormats off`). `FixedRemoteConfig` (androidTest) fixes the Remote Config values; no Firebase console value was changed. The app locale is Korean and the theme comes from `-e theme light|dark`. Pages show the offline Seoul corpus fixture; the test app has no weather server. At each state the test asserts the layout (the banner 8 dp above the menu at its width, the last block above the stack when scrolled to the end, the banner hidden with the keyboard). The phone is the AVD `tw_prerel36` (1080×2400 px, 420 dpi); the tablet is `tw_api36_tablet` (2560×1600 px, 320 dpi, landscape), whose window keeps the banner (BA-7: the viewport above the stack stays over 360 dp). Both ran headless with SwiftShader.

Every image is a whole-screen capture (`UiAutomation.takeScreenshot`), with the status bar and the navigation bar. The page content behind the translucent menu is visible. Images were downscaled to at most 900 px with `sips -Z 900`.

## Physical phone

On AK's decision of 2026-12-02 ("A방식"), a local R8 release build of `4315eb01c` (2.2.0, 202000; `gradle-release.sh --without-crashlytics-upload`, nothing uploaded, tagged or published), signed with the key of the installed 2.1.0 candidate (certificate SHA-256 `c3c72d24…48c9f1`, checked with `apksigner verify --print-certs`; APK SHA-256 `f48c2ead…2dfc9`), was installed in place over that candidate (201001) on the Galaxy S21+ (SM-G996N, Android 15), keeping its data. The captures are `adb exec-out screencap` images, downscaled with `sips -Z 900`. The app's own theme setting was switched to dark for the dark captures and back to light afterwards.

The release build serves real ads, and the phone's production Remote Config turns the banner on: the app requested it, but the phone's network did not resolve Google's ad server (`Unable to resolve host "googleads.g.doubleclick.net"`), so the load failed (no fill). These captures therefore show the no-fill state on a real device: no strip and no banner-height gap remain, and the page's padding covers the menu only (BA-4, BA-10). The test banner is shown on the emulators above.

| File | Appearance | State | Navigation |
| --- | --- | --- | --- |
| `phone-light-hourly-nofill.png` | light | Hourly after the banner's no-fill: the page runs under the translucent menu | Samsung three-button |
| `phone-dark-hourly-nofill.png` | dark | Hourly; the three-button bar takes the dark scrim | Samsung three-button |
| `phone-dark-air-end-nofill.png` | dark | Air scrolled to the end: the stations end above the menu (BA-12) | Samsung three-button |
| `phone-light-search-keyboard.png` | light | Saved Places search with the keyboard up (Google Places results for "seoul") | Samsung three-button |

## The four tabs, with and without the banner (phone)

| Tab | Light, banner | Light, no banner | Dark, banner | Dark, no banner |
| --- | --- | --- | --- | --- |
| Saved Places | `emu-light-search-banner.png` | `emu-light-search-nobanner.png` | `emu-dark-search-banner.png` | `emu-dark-search-nobanner.png` |
| Hourly | `emu-light-hourly-banner.png` | `emu-light-hourly-nobanner.png` | `emu-dark-hourly-banner-3button.png` | `emu-dark-hourly-nobanner.png` |
| Daily | `emu-light-daily-banner-end.png` (scrolled to the end) | `emu-light-daily-nobanner.png` | `emu-dark-daily-banner-gesture.png` | `emu-dark-daily-nobanner.png` |
| Air | `emu-light-air-banner-end.png` (scrolled to the end) | `emu-light-air-nobanner-end.png` (scrolled to the end) | `emu-dark-air-banner-gesture.png` | `emu-dark-air-nobanner.png` |

Without a banner the page runs under the menu alone and its padding covers the menu only (BA-10). Scrolled to the end, the last card ends above the banner, or above the menu without one (BA-12).

## Further states

| File | Device | Appearance | State | Navigation |
| --- | --- | --- | --- | --- |
| `emu-light-search-keyboard.png` | phone | light | Saved Places search: the keyboard hides the banner (BA-11) | three-button |
| `emu-dark-search-keyboard-gesture.png` | phone | dark | Saved Places search: the keyboard hides the banner (BA-11) | gesture |
| `emu-light-hourly-banner-gesture.png` | phone | light | Hourly with the test banner | gesture |
| `emu-dark-hourly-banner-end-gesture.png` | phone | dark | Hourly scrolled to the end with the test banner (BA-12) | gesture |
| `tablet-light-hourly-banner.png` | tablet, landscape | light | Hourly; the banner at the menu's 600 dp width, centered | gesture |
| `tablet-dark-daily-banner.png` | tablet, landscape | dark | Daily with the test banner at 600 dp | gesture |
| `tablet-light-air-nobanner-end.png` | tablet, landscape | light | Air scrolled to the end without a banner (BA-10) | gesture |

The phone images in three-button navigation use the light theme from `1c089bb64` and the dark theme from `36e39d52d` (the dark navigation-bar style); the gesture images come from `1c089bb64`, whose app differs from `36e39d52d` only in the dark three-button bar; the tablet images come from `36e39d52d`.
