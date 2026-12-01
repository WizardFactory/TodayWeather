# Issue #3261 captures: iOS rounded menu and banner strip

Captured on 2026-12-01 from branch `feat/3261-ios-bottom-layout` (head `8efa42ea9`). The later commits change nothing these images show: `ca264d497` adds accessibility actions and test seams, and the review round-1 fixes (`c6f6dada9` and later) change when the strip is reported, reserved and released (pointer scrolls, another screen's keyboard, owner changes, app covers, a new adaptive height) and keep the banner hidden during a Saved Places search also after the keyboard closes. The captured states lay out the same, so the images were not recaptured.

Source: the app-hosted `BottomAreaCaptureTests`. It runs the app's real UMP flow and the Google Mobile Ads SDK with Google's iOS adaptive banner demo unit. The test fixes the Remote Config values: banner on, native cards and the interstitial off. No Firebase console values were changed. Pages show the offline Seoul, Busan and London fixtures.

Images were downscaled to at most 900 px with `sips -Z 900`. Window renders leave the status bar blank. The keyboard images are whole-screen captures.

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
| `device-light-forecast-nobanner.png` | iPhone 12 Pro Max, physical | light | Hourly | none: no strip, no gap (BA-10) |
| `device-dark-forecast-nobanner.png` | iPhone 12 Pro Max, physical | dark | Hourly | none |
| `device-light-forecast-banner-end.png` | iPhone 12 Pro Max, physical | light | Hourly, scrolled to the end | loaded test banner (BA-12) |
| `device-light-air-banner-end.png` | iPhone 12 Pro Max, physical | light | Air, scrolled to the end | loaded test banner (BA-12) |
| `device-light-search-keyboard.png` | iPhone 12 Pro Max, physical | light | Saved Places search | hidden by the keyboard (BA-11) |
| `sim-se-light-forecast-banner.png` | iPhone SE simulator (iOS 26.5) | light | Hourly | loaded test banner |
| `sim-se-light-search-keyboard.png` | iPhone SE simulator | light | Saved Places search | hidden by the keyboard |
| `sim-landscape-ax3-forecast.png` | iPhone 16 simulator, landscape, accessibility text size 3 | light | Hourly | omitted: viewport under 360 pt (BA-7) |
