# Issue #3270 captures: Android floating menu and banner

Captured on 2026-12-02 from branch `feat/3270-android-floating-menu` (apps built at `1c089bb64` and `36e39d52d`), after AK's decision of 2026-12-02 that Android follows the iOS layout of #3261 (reference: the AdMob iOS app). There is no separate bottom area: the page runs the full screen height and scrolls under the translucent rounded menu (the page blurred behind it on API 31 and later), and the banner floats directly above the menu, at the menu's width, with an 8 dp non-interactive gap. These images replace the opaque bottom area of #3259, where the banner sat below the menu. The review fixes of round 1 (CODEX-3271-1..-9) change no pixel of these screens on these windows: the touch guard moved behind the ad, the request waits for the laid-out strip, and the width, height, share-sheet and navigation-style fixes concern narrow windows, height changes, the share sheet and configuration changes.

Source: `AdsDeviceTest#theRemoteSwitchesSelectTheAnchoredBanner` on task-owned API 36 emulators, online, with the Google Mobile Ads SDK, the app's real UMP flow and Google's adaptive banner test unit (`-e ads online -e adFormats banner`), or with the banner switched off (`-e adFormats off`). `FixedRemoteConfig` (androidTest) fixes the Remote Config values; no Firebase console value was changed. The app locale is Korean and the theme comes from `-e theme light|dark`. Pages show the offline Seoul corpus fixture; the test app has no weather server. At each state the test asserts the layout (the banner 8 dp above the menu at its width, the last block above the stack when scrolled to the end, the banner hidden with the keyboard). The phone is the AVD `tw_prerel36` (1080×2400 px, 420 dpi); the tablet is `tw_api36_tablet` (2560×1600 px, 320 dpi, landscape), whose window keeps the banner (BA-7: the viewport above the stack stays over 360 dp). Both ran headless with SwiftShader.

Every image is a whole-screen capture (`UiAutomation.takeScreenshot`), with the status bar and the navigation bar. The page content behind the translucent menu is visible. Images were downscaled to at most 900 px with `sips -Z 900`.

**Physical phone: pending.** The attached Galaxy S21+ carries the release-signed Android 2.1.0 candidate (201001); a debug build cannot be installed over it in place, and whether a release-key build of this branch may be is AK's decision, not yet given. Nothing was installed on it.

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
