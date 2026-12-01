# Issue #3261 captures: iOS floating menu and banner

Captured on 2026-12-01 from branch `feat/3261-ios-bottom-layout` at `733310913`, after AK's layout change of 2026-12-01 (reference: the AdMob iOS app). There is no separate bottom area: the page runs the full screen height and scrolls under the translucent rounded menu, and the banner floats directly above the menu with an 8 pt non-interactive gap. These images replace the earlier captures of the opaque bottom area with the banner below the menu.

Source: the app-hosted `BottomAreaCaptureTests`. It runs the app's real UMP flow and the Google Mobile Ads SDK with Google's iOS adaptive banner demo unit. The test fixes the Remote Config values: banner on, native cards and the interstitial off. No Firebase console values were changed. Pages show the offline Seoul, Busan and London fixtures.

Review round 7 (CODEX-3269-21) made the selected tab's label semibold. The `sim-iphone16-*` and `sim-landscape-*` images were recaptured with that change on 2026-12-01, in the commit that made it. The `device-*` and `sim-se-*` images predate it and still show a regular-weight selected label; nothing else they show changed.

Every image is a whole-screen capture taken while the test held each state: `xcrun devicectl device capture screenshot` on the iPhone and `xcrun simctl io screenshot` on the simulators. The status bar and the page content behind the translucent menu are visible. Images were downscaled to at most 900 px with `sips -Z 900`.

| File | Device | Appearance | Tab | Banner |
| --- | --- | --- | --- | --- |
| `device-light-search-banner.png` | iPhone 12 Pro Max (iOS 26), physical | light | Saved Places | loaded test banner |
| `device-light-forecast-banner.png` | iPhone 12 Pro Max, physical | light | Hourly | loaded test banner |
| `device-light-dailyforecast-banner.png` | iPhone 12 Pro Max, physical | light | Daily | loaded test banner |
| `device-light-air-banner.png` | iPhone 12 Pro Max, physical | light | Air | loaded test banner |
| `device-dark-search-banner.png` | iPhone 12 Pro Max, physical | dark | Saved Places | loaded test banner |
| `device-dark-forecast-banner.png` | iPhone 12 Pro Max, physical | dark | Hourly | loaded test banner |
| `device-dark-dailyforecast-banner.png` | iPhone 12 Pro Max, physical | dark | Daily | loaded test banner |
| `device-dark-air-banner.png` | iPhone 12 Pro Max, physical | dark | Air | loaded test banner |
| `device-light-forecast-nobanner.png` | iPhone 12 Pro Max, physical | light | Hourly | none: the page runs under the menu alone (BA-10) |
| `device-dark-forecast-nobanner.png` | iPhone 12 Pro Max, physical | dark | Hourly | none |
| `device-light-forecast-banner-end.png` | iPhone 12 Pro Max, physical | light | Hourly, scrolled to the end | loaded test banner; the last row ends above it (BA-12) |
| `device-light-air-banner-end.png` | iPhone 12 Pro Max, physical | light | Air, scrolled to the end | loaded test banner (BA-12) |
| `device-light-search-keyboard.png` | iPhone 12 Pro Max, physical | light | Saved Places search | hidden by the keyboard (BA-11) |
| `sim-iphone16-dark-air-banner.png` | iPhone 16 simulator (iOS 26.5) | dark | Air | loaded test banner; the page shows through the menu |
| `sim-iphone16-light-forecast-banner-end.png` | iPhone 16 simulator | light | Hourly, scrolled to the end | loaded test banner (BA-12) |
| `sim-se-light-forecast-banner.png` | iPhone SE (3rd generation) simulator (iOS 26.5) | light | Hourly | loaded test banner |
| `sim-se-light-search-keyboard.png` | iPhone SE (3rd generation) simulator | light | Saved Places search | hidden by the keyboard |
| `sim-landscape-ax3-forecast.png` | iPhone 16 simulator, landscape, accessibility text size 3 | light | Hourly | omitted: viewport under 360 pt (BA-7) |
