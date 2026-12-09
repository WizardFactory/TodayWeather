# Issue #3392 captures (Android): a full-width tab bar

These captures were taken on 2026-12-09, after AK's decision of the same day that the Android tab menu becomes a full-width bar, as in YouTube Android ([spec](../../../../../specs/issue-3246.md#bottom-area) BA-1, BA-2 and BA-8). They come from two builds on branch `feat/3392-android-full-width-tab-bar`:

- **Before:** built from `04561f4ad`, the base: the floating rounded menu of #3270.
- **After:** built from `05f2de71a`: the change (`f02cd3fae`) with the fixes of Codex round 1 on PR #3393, the banner requested at the strip's pixels and one hairline, the bar's own (CODEX-3393-1 to -3). The after captures were taken again with it on 2026-12-09; the first after captures, from `18a678056`, showed a second hairline at the page's end above the banner.

Both are debug builds with the Firebase configuration. Each serves Google's adaptive banner test unit (`ca-app-pub-3940256099942544/9214589741`) through the Google Mobile Ads SDK and the app's real UMP flow.

**Device.** One task-owned API 36 emulator: a Pixel 8 AVD with the `google_apis` arm64 image (1080×2400 px, 420 dpi, gesture navigation), headless and online. The system language is English, so the app's texts are English. The saved place is 서울.

**Seeding the state.** `AdsDeviceTest#theRemoteSwitchesSelectTheAnchoredBanner` (`-e ads online -e adFormats banner -e theme dark`, then `-e theme light`, the app's data cleared before each) set up each run. It closes the start choice, seeds the saved place in the given theme and walks the four tabs, asserting on each that the loaded banner sits 8 dp above the bar at its width. `FixedRemoteConfig` (androidTest) fixes the Remote Config values. Both builds passed both walks. The phone captures are the walk's own Hourly captures (`UiAutomation.takeScreenshot`).

**Large text and tablet.** After the light walk, the app was opened from the launcher and captured with `adb exec-out screencap`:

- at the system's largest font scale, 2.0 (`settings put system font_scale 2.0`);
- in a tablet-sized window: the same emulator with `wm size 2560x1600` and `wm density 320`, a 1280×800 dp landscape window. This is a display override of the phone AVD, not a tablet device image.

Both settings were reset afterwards. Every capture shows the loaded test banner.

**Image processing.** Every image is converted to RGB and downscaled with Lanczos to at most 900 px (portrait captures to 900 px high, the landscape capture to 900 px wide). The bottom-area images are the lowest 480 px of the light phone capture at full resolution, scaled to 900 px wide.

| File | Build | What it shows |
| --- | --- | --- |
| `before-phone-light.png` | before | Hourly in the light theme: the rounded menu 16 dp from the sides with the soft pill on Hourly, and the banner at the menu's width above it. |
| `after-phone-light.png` | after | The same: the opaque bar across the whole width with its hairline at its top, the filled clock glyph and a semibold label on Hourly with no pill, and the banner at the window's width above it, 8 dp apart. The bar's white runs under the gesture handle. |
| `before-phone-dark.png` | before | Hourly in the dark theme with the rounded menu. |
| `after-phone-dark.png` | after | The same with the full-width bar on its dark surface. |
| `before-phone-font-2.0.png` | before | Hourly at font scale 2.0: the rounded menu grows and Locations wraps. |
| `after-phone-font-2.0.png` | after | The same with the bar: the labels stay under the icons, Locations wraps and the bar grows; the banner is kept. |
| `before-tablet-landscape.png` | before | The 1280×800 dp window: the menu and the banner capped at 600 dp in the middle. |
| `after-tablet-landscape.png` | after | The same window: the bar and the banner span the whole width. |
| `before-bottom.png` | before | The bottom area enlarged: the banner, the gap, the rounded menu with its outline and pill, and the page's background around them. |
| `after-bottom.png` | after | The bottom area enlarged: the banner and the bar at the same edges, the 8 dp gap showing the page's background, the bar's hairline as the one line (the thin frame around the ad is the test creative's own), and the bar's surface under the gesture inset. At 1,080 px and 420 dpi the request is 411 dp, an ad of 1,078 px centered in the strip, 1 px at each side. |

Not captured: three-button navigation (the bar then ends at the navigation bar; `ShellTabBarTest` covers it), high-contrast text (the 2 dp line over the selected tab; `ShellTabBarTest`), and a physical device.
