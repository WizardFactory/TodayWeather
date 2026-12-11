# Issue #3270 captures: Android banner above an opaque floating menu (design E)

Captured on 2026-12-02 from branch `feat/3270-android-floating-menu`, apps built from `1e0045e57` (emulators) and `61358963b` (phone; the same app code), after AK's decision of 2026-12-02 (design E): the banner strip is a fixed space with no app content under it, as AdMob's banner guidance asks ("Banner ads should not float or hover over app content"; allocate "a fixed space for the banner ad so that no app content will appear in that space"), and the rounded floating menu is opaque. Each page's viewport ends at the top of the stack, at a 1 px hairline in the theme's divider color; the strip's margins, the 8 dp gap and the area around the menu show the page's background. These images replace the earlier captures of the translucent menu with the page under it.

Source (emulators): `AdsDeviceTest#theRemoteSwitchesSelectTheAnchoredBanner` on task-owned API 36 emulators, online, with the Google Mobile Ads SDK, the app's real UMP flow and Google's adaptive banner test unit (`-e ads online -e adFormats banner`), or with the banner switched off (`-e adFormats off`). `FixedRemoteConfig` (androidTest) fixes the Remote Config values; no Firebase console value was changed. The app locale is Korean and the theme comes from `-e theme light|dark`. Pages show the offline Seoul corpus fixture; the test app has no weather server. At each state the test asserts the layout (the banner 8 dp above the menu at its width, the last block above the stack when scrolled to the end, the banner hidden with the keyboard). The phone is the AVD `tw_prerel36` (1080×2400 px, 420 dpi); the tablet is `tw_api36_tablet` (2560×1600 px, 320 dpi, landscape), whose window keeps the banner (BA-7: the viewport above the stack stays over 360 dp). Both ran headless with SwiftShader.

Every image is a whole-screen capture (`UiAutomation.takeScreenshot` on the emulators, `adb exec-out screencap` on the phone), with the status bar and the navigation bar, downscaled to at most 900 px with `sips -Z 900`.

## The four tabs, with and without the banner (emulator phone, three-button navigation)

| Tab | Light, banner | Light, no banner | Dark, banner | Dark, no banner |
| --- | --- | --- | --- | --- |
| Saved Places | `emu-light-search-banner.png` | `emu-light-search-nobanner.png` | `emu-dark-search-banner.png` | `emu-dark-search-nobanner.png` |
| Hourly | `emu-light-hourly-banner.png` | `emu-light-hourly-nobanner.png` | `emu-dark-hourly-banner-3button.png` | `emu-dark-hourly-nobanner.png` |
| Daily | `emu-light-daily-banner-end.png` (scrolled to the end) | `emu-light-daily-nobanner.png` | `emu-dark-daily-banner-gesture.png` (gesture) | `emu-dark-daily-nobanner.png` |
| Air | `emu-light-air-banner-end.png` (scrolled to the end) | `emu-light-air-nobanner-end.png` (scrolled to the end) | `emu-dark-air-banner-gesture.png` (gesture) | `emu-dark-air-nobanner.png` |

Without a banner the page ends above the menu block and no banner-height gap remains (BA-10). Scrolled to the end, the last card ends right above the stack (BA-12).

## Further states

| File | Device | Appearance | State | Navigation |
| --- | --- | --- | --- | --- |
| `emu-light-search-keyboard.png` | phone | light | Saved Places search: the keyboard hides the banner (BA-11) | three-button |
| `emu-light-settings-banner.png` | phone | light | Settings (units), a page over the tabs: it ends at the hairline above the banner, and its cover hides the menu (round 11, CODEX-3271-35; app built from the round-11 code) | three-button |
| `emu-dark-search-keyboard-gesture.png` | phone | dark | Saved Places search: the keyboard hides the banner (BA-11) | gesture |
| `emu-light-hourly-banner-gesture.png` | phone | light | Hourly with the test banner | gesture |
| `emu-dark-hourly-banner-end-gesture.png` | phone | dark | Hourly scrolled to the end with the test banner (BA-12) | gesture |
| `tablet-light-hourly-banner.png` | tablet, landscape | light | Hourly; the banner at the menu's 600 dp width, centered | gesture |
| `tablet-dark-daily-banner.png` | tablet, landscape | dark | Daily with the test banner at 600 dp | gesture |
| `tablet-light-air-nobanner-end.png` | tablet, landscape | light | Air scrolled to the end without a banner (BA-10) | gesture |

## Physical phone

As on AK's decision of 2026-12-02 ("A방식") for the earlier captures, a local R8 release build of `61358963b` (2.2.0, 202000; `gradle-release.sh --without-crashlytics-upload`, nothing uploaded, tagged or published), signed with the key of the installed build (certificate SHA-256 `c3c72d24…48c9f1`, checked with `apksigner verify --print-certs`; APK SHA-256 `fddb2ddb…15a51`), was installed in place with `adb install -r` over the 202000 capture build on the Galaxy S21+ (SM-G996N, Android 15), keeping its data (first install time unchanged). The app's own theme setting was switched to dark for the dark captures and back to light afterwards. The release build serves real ads and the phone's production Remote Config turns the banner on; this time the banner filled with a real ad. The saved places are city-level (서울, 부산), and the search shows Google's public suggestions for "seoul".

| File | Appearance | State | Navigation |
| --- | --- | --- | --- |
| `phone-light-hourly-banner.png` | light | Hourly with a real banner above the opaque menu | Samsung three-button |
| `phone-light-air-end.png` | light | Air scrolled to the end: the stations end at the hairline above the banner (BA-12) | Samsung three-button |
| `phone-light-search-keyboard.png` | light | Saved Places search with the keyboard up: the banner is hidden (BA-11) | Samsung three-button |
| `phone-dark-hourly-banner.png` | dark | Hourly with a real banner; the three-button bar takes the dark scrim | Samsung three-button |
| `phone-dark-air-end.png` | dark | Air scrolled to the end above the banner | Samsung three-button |
