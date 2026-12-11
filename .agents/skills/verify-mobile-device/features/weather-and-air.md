# Weather and air (`SMK-03`)

Verifies live server forecast loading, yesterday comparison, hourly and daily chart horizontal scrolling, air quality detail cards, and pull-to-refresh across `S03`, `S04`, and `S05`.

## Sub-features

- `SMK-03a` **Hourly weather (`S03`):** live temperature, sky icon, yesterday comparison text, horizontal scroll of the hourly chart, detail cards, and pull-to-refresh update.
- `SMK-03b` **Daily weather (`S04`):** daily chart horizontal scroll, daily AQI/dust rows, and three-day details.
- `SMK-03c` **Air quality (`S05`):** grade face/advice, gauge, hourly bars, pollutant cells, and station list.

## How to get to it (user POV)

- Tap the bottom tabs for Hourly (`S03`), Daily (`S04`), and Air (`S05`).
- Drag horizontally inside the hourly or daily chart card to scroll forecast columns; pull down near the top of the page to trigger refresh.
- Reference contracts: [Android parity S03–S05](../../../../android/parity.md#weather-pages-s03s05), [iOS parity S03–S05](../../../../ios/parity.md#weather-pages-s03s05).

## Driving it with adb / devicectl

Preconditions: `SMK-01` and `SMK-02` completed with at least one valid saved place (prefer a Korea city so full KMA + AirKorea data renders).

- **Android `SMK-03` weather & air traversal (CLI):**
  1. On `S03`, capture `$OUT/android/smk-03-hourly.png`; verify real temperatures, sky icons, and yesterday comparison (not empty placeholders or an error/retry popup).
  2. Perform a horizontal swipe inside the hourly chart region (`adb -s "$ANDROID_SERIAL" shell input swipe <xRight> <chartY> <xLeft> <chartY> 300`), then capture `$OUT/android/smk-03-hourly-chart.png`; confirm chart timestamps advance without switching pages.
  3. Pull down to refresh (`input swipe <midX> <topY> <midX> <midY> 350`) and wait 3 seconds; confirm refresh completes cleanly with no stuck spinner.
  4. Tap Daily (`S04`), capture `$OUT/android/smk-03-daily.png`, then swipe horizontally inside the daily chart region (`input swipe <xRight> <dailyChartY> <xLeft> <dailyChartY> 300`) and capture `$OUT/android/smk-03-daily-chart.png`; confirm date columns advance without switching saved places.
  5. Tap Air (`S05`) and capture `$OUT/android/smk-03-air.png`.
  Expected: all three screens display live server values, both hourly and daily charts scroll horizontally with legible labels, and there is no clipped or missing text (especially critical on Tier B R8 builds).
- **iOS `SMK-03` weather & air traversal (Guided manual + CLI capture):**
  - Operator visits Hourly (`S03`), scrolls the hourly chart horizontally, pulls to refresh, visits Daily (`S04`) and scrolls the daily chart horizontally, then visits Air (`S05`).
  - Capture `$OUT/ios/smk-03-hourly.png`, `smk-03-daily.png`, `smk-03-daily-chart.png`, and `smk-03-air.png` with `xcrun devicectl device capture screenshot --device "$IOS_UDID" --destination <path>`. If the operator cannot drive the UI during the session, record `MANUAL_REQUIRED`.

## Gotchas

- **Missing `TW_SERVER_URL` / `TWServerURL`:** a build made without private server inputs cannot load live weather; check doctor output and `SMK-01` screenshot immediately if every screen stays empty.
- **Horizontal swipe placement:** swiping outside the chart container switches saved places instead of scrolling the chart; measure the chart's Y-band from `smk-03-hourly.png` before injecting Android `input swipe`.
- **Non-Korea locations:** cities outside Korea use world-weather/AQI feeds and may omit some Korean-specific station rows; test at least one Korean city when validating full KMA/AirKorea rendering.
