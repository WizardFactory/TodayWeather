# Issue #3395 captures (Android): short tab labels, then icons only

These captures were taken on 2026-12-09, after AK's decision of the same day: a tab label that would wrap uses a short label, and if the short label would also wrap, the tabs show icons only, one form for the whole bar ([spec](../../../../../specs/issue-3246.md#tab-labels), BA-8). German's Locations label becomes "Favoriten". They come from two debug builds:

- **Before:** built from `01deb32c4`, the head of PR #3393 (the full-width tab bar of #3392).
- **After:** built from `0ee33a0fa` on branch `feat/3395-android-tab-labels`, the change on top of it.

Both builds have the legacy server URL from the private `private.properties` (copied in for the build and removed after it) and no Firebase configuration, so Firebase stays uninitialized. On this window no banner shows in either build: BA-7 omits it below a 360 dp viewport.

**Device.** One task-owned API 36 emulator, AVD `tw_api36_capture` (Pixel 8, `google_apis` arm64, 1080×2400 px, 420 dpi, gesture navigation), headless and online. The smallest supported window, 320×480 dp, was set with `wm size 840x1260` at density 420, and reset afterwards with the font scale and the app locale.

**State and method.** The before build and its test APK were installed and seeded with `AdsDeviceTest#theRemoteSwitchesSelectTheAnchoredBanner` (`-e ads online -e adFormats off -e theme light`), which closes the start choice and saves 서울 in the light theme. The after build was installed over it with `install -r`. For each capture the app language was set with `cmd locale set-app-locales` (the system language stays ko-KR) and the font scale with `settings put system font_scale`. The app was started fresh (`am force-stop`, `am start`), and after 15 s the Hourly tab was tapped at the centre of its node from `uiautomator dump`, found by its label (before) or its content description (after, the full label in every form). The screen was taken with `adb exec-out screencap` 15 s later. The weather is live server data for 서울, so the page texts follow the app language.

**Image processing.** Each 840×1260 px capture is converted to RGB and downscaled with Lanczos to 900 px high.

| File | Build | Language, font scale | What the bar shows |
| --- | --- | --- | --- |
| `before-en-1.0-hourly.png` | before | English, 1.0 | Locations, Hourly, Daily, AQI on one line each. |
| `after-en-1.0-hourly.png` | after | English, 1.0 | The same full labels: they all fit. |
| `before-en-1.3-hourly.png` | before | English, 1.3 | Full labels, one line each. |
| `after-en-1.3-hourly.png` | after | English, 1.3 | The same full labels. |
| `before-de-1.0-hourly.png` | before | German, 1.0 | "Niederlas- / sungen" on two lines, the bar taller. |
| `after-de-1.0-hourly.png` | after | German, 1.0 | Favoriten, Stündlich, Täglich, AQI, one line each. |
| `before-de-1.3-hourly.png` | before | German, 1.3 | "Niederlas- / sungen" on two lines. |
| `after-de-1.3-hourly.png` | after | German, 1.3 | Favoriten, Stündlich, Täglich, AQI, one line each. |
| `before-de-2.0-hourly.png` | before | German, 2.0 | "Nie- / derlas- / sungen" on three lines and "Stünd- / lich" on two. |
| `after-de-2.0-hourly.png` | after | German, 2.0 | The short labels Orte, Std., Tage, AQI. |
| `before-ja-2.0-hourly.png` | before | Japanese, 2.0 | Every label on two or three lines. |
| `after-ja-2.0-hourly.png` | after | Japanese, 2.0 | Icons only; the bar is 48 dp (126 px). |
| `after-ja-1.0-hourly.png` | after | Japanese, 1.0 | The short labels お気に入り, 時間別, 日別, 大気: 時間ごとの天気 does not fit an 80 dp tab. |
| `after-ko-2.0-hourly.png` | after | Korean, 2.0 | Icons only. |

The `uiautomator` dumps after the tap give each tab's content description as its full label in every form, for example お気に入り, 時間ごとの天気, 日ごとの天気 and 空気質指数 with icons only, and Favoriten, Stündlich, Täglich and AQI with the German short labels.

**Review round 1 of PR #3396.** Each tab became one accessibility node and the bar's form and height are now decided in the composition that plans the bottom stack (CODEX-3396-1 to -3). The eight after captures were taken again the same way from a debug build of `60d2c482f` (installed fresh and seeded as above) and compared with the images here: the bar and everything below its top edge are the same pixels in all eight, apart from the gesture handle below the bar in two of them, which takes its color from what is behind it. After review round 2 (CODEX-3396-5: the form and height follow the width each layout pass gives the bar), the same eight captures were taken again from a debug build of `36cd14357` with the same result: the bar and everything below its top edge match these images apart from the gesture handle. The images here therefore stand for all three builds. In the new dumps each tab is a single node, its content description the full label, with no text and no child nodes; the before build and `0ee33a0fa` had the glyph and the visible label (for example "Std.") as child text nodes beside it. Later review rounds after `36cd14357` (selected-independent bar height across both weights, `BannerStripBox` `SubcomposeLayout` withdrawal, `PageViewport.prepare`/`commit`, live cover-state reading through `CODEX-3396-14`, and tightening `BottomArea.GAP_DP` from 8 dp to 4 dp per AK 2026-12-10) changed layout, timing and banner-gap code without re-running the 320×480 dp captures; regular and semibold labels share line height and the 320×480 dp captures show no banner (BA-7 omits it), while new screenshots were not retaken after `36cd14357`.

The forms on the emulator match `TabLabelsFitTest` (JVM, Robolectric) at the same window: full labels at 1.0 in every catalog but Japanese, German's short labels and Japanese's and Korean's icons only at 2.0.

Not captured: a physical device, the dark and old themes, three-button navigation, Bold Text (the font weight adjustment), and the page's own texts at font scale 2.0, which this issue does not change (the hourly chart's hour row is cut at the window's edge in both builds).
