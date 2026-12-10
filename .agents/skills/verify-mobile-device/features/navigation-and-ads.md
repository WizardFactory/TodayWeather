# Navigation and ads (`SMK-04`, `SMK-05`)

Verifies the 4-destination bottom tab bar, locale/font-scale adaptation, and the `2.2.0+` banner and App Open placement rules (`BA-1`–`BA-12`, `PR-1`–`PR-5`) on physical devices without ever clicking an ad.

## Sub-features

- `SMK-04` **Bottom tab bar and adaptation (`BA-8`):** 4-tab switching (Hourly, Daily, Air, Places), legible labels and selected indicators at default and enlarged font scales / long-label locales (such as German), icon fallback where applicable, and accessibility label checks.
- `SMK-05` **Banner, App Open, and non-overlap (`BA-1`–`BA-12`, `PR-1`–`PR-5`):** Android full-width opaque bottom bar with fixed banner strip directly above it (no page content under the strip); iOS floating translucent tab menu with reserved banner strip above it and matching bottom content inset; background→foreground App Open return and banner restoration on close; Tier A test ad vs Tier B production ad check.

## How to get to it (user POV)

- Tap each of the 4 bottom tabs in order and scroll each tab (`S02`, `S03`, `S04`, `S05`) to the very bottom.
- Increase system font scale (Android `font_scale` / iOS Dynamic Type) or switch language to a long-label locale (e.g., German) to inspect bottom tab fit.
- Send the app to Home and return from the launcher to observe App Open behavior when enabled by Remote Config (`tw_app_open_enabled`, `tw_app_open_chance`, `tw_app_open_daily_cap`).
- Reference contract: [issue-3246 spec](../../../../specs/issue-3246.md#bottom-area).

## Driving it with adb / devicectl

Preconditions: `SMK-03` passed; initial Android `font_scale` recorded in `$OUT/android/font-scale-before.txt`. **Never tap inside any ad view.**

- **Android `SMK-04` tab switching, font-scale, and accessibility check (CLI + Guided manual):**
  1. Validate `$OUT/android/font-scale-before.txt` BEFORE mutating device settings: confirm the file exists and contains either `null` or a decimal number (`^[0-9]+(\.[0-9]+)?$`). If not, stop and mark `BLOCKED`. Tap all 4 tabs from the bottom bar and capture `$OUT/android/smk-04-tabs-default.png`.
  2. Temporarily enlarge text (`adb -s "$ANDROID_SERIAL" shell settings put system font_scale 1.3 || exit 1`), wait 2 seconds, capture `$OUT/android/smk-04-tabs-font13.png`, then immediately restore and verify using the exact same restore block as `SMK-09`:
     ```sh
     ORIG_SCALE="$(tr -d '\r\n' < "$OUT/android/font-scale-before.txt")"
     if [ "$ORIG_SCALE" = "null" ]; then
       if ! adb -s "$ANDROID_SERIAL" shell settings delete system font_scale; then
         echo "BLOCKED: failed to delete font_scale" >&2; exit 1
       fi
     elif printf '%s\n' "$ORIG_SCALE" | grep -Eq '^[0-9]+(\.[0-9]+)?$'; then
       if ! adb -s "$ANDROID_SERIAL" shell settings put system font_scale "$ORIG_SCALE"; then
         echo "BLOCKED: failed to restore font_scale" >&2; exit 1
       fi
     else
       echo "BLOCKED: invalid font_scale baseline: $ORIG_SCALE" >&2; exit 1
     fi
     if ! RAW_AFTER="$(adb -s "$ANDROID_SERIAL" shell settings get system font_scale)"; then
       echo "BLOCKED: failed to re-read font_scale" >&2; exit 1
     fi
     AFTER_SCALE="$(printf '%s' "$RAW_AFTER" | tr -d '\r\n')"
     printf '%s\n' "$AFTER_SCALE" > "$OUT/android/font-scale-after.txt"
     if [ "$AFTER_SCALE" != "$ORIG_SCALE" ]; then
       echo "FAIL: font_scale restore mismatch (expected=$ORIG_SCALE actual=$AFTER_SCALE)" >&2; exit 1
     fi
     ```
  3. **Accessibility (TalkBack — Guided manual):** with TalkBack enabled (or inspected when authorized), verify each bottom tab announces its localized label and selected-tab state (`BA-8`). If TalkBack is not run in a CLI-only session, record that sub-check explicitly as `MANUAL_REQUIRED`.
  Expected: labels stay legible with zero truncation, overlap, or broken bar height (labels may wrap and the bar may grow per `BA-8`); the bar remains anchored at the bottom without shifting.
- **Android `SMK-05` scroll-to-bottom non-overlap, per-tab handler check (`BA-12`), & background return (CLI):**
  1. Scroll **all four tabs** (`S02` Saved Places, `S03` Hourly, `S04` Daily, `S05` Air) to the very bottom using upward swipes (`input swipe <midX> <lowY> <midX> <highY> 350`), staying well above the banner strip, and capture `$OUT/android/smk-05-bottom-<tab>.png` for each tab.
  2. Verify the **actual lowest actionable item** above the bottom stack (outside the ad strip) on **each** tab and record each tab's result explicitly (`BA-12`):
     - `S02` Saved Places: tap the bottom saved-place row (switches to that place) or its bell icon (`S09`).
     - `S03` Hourly: inspect which actionable item is actually rendered lowest above the bottom stack for the live response (`BottomAreaWalk.kt` / `WeatherTab.kt` / `WeatherScreens.swift`) — if the forecast attribution/source row is lowest, tap it and confirm the forecast source popup opens (then dismiss it); if the air-standard link (`한국환경공단 >`) is lowest, tap it and confirm `S07` opens (then press Back).
     - `S04` Daily: when the daily AQI/dust table is present for that place, tap it and confirm it opens the `S05` Air tab (`BottomAreaWalk.kt` / `WeatherPageView.swift`); when the live response has no daily AQI table (ending at the static 3-day detail grid), record `no daily AQI table present in live response; static bottom grid clears banner` explicitly rather than claiming a handler tap ran.
     - `S05` Air: when selectable station cards (`측정소`) appear at the bottom, tap the lowest selectable station card and confirm the displayed station/air grade updates without hitting the banner or bottom bar; if no station cards appear for that place, tap the bottom air-standard link (`S07`).
     If any tab's lowest actionable handler was not checked, record that tab explicitly as `NOT_RUN` rather than claiming full `BA-12` coverage.
  3. Verify visually: full-width opaque bottom bar, 1 px hairline divider, fixed banner strip above the bar with an 8 dp gap (when eligible under `BA-7`), **no page content drawn under the banner or bar**. Distinguish legitimate suppression (`BA-7`, Remote Config off) or no-fill from an observed fill: only mark ad-display verified when a Google test banner (Tier A) or production banner with zero test ads (Tier B) is actually visible in the screenshot.
  4. Record the current tab, place, and scroll position, press Home (`adb -s "$ANDROID_SERIAL" shell input keyevent KEYCODE_HOME`), wait 3 seconds, return to TodayWeather (`am start -W -n net.wizardfactory.todayweather/.MainActivity`), and capture `$OUT/android/smk-05-return.png`. If an App Open ad appears, close it via its close control (never the creative body), capture `$OUT/android/smk-05-after-app-open.png`, and confirm the **same tab, place, scroll position (`PR-3`), and banner (`PR-4`)** restore cleanly.
- **iOS `SMK-04` & `SMK-05` (Guided manual + CLI capture):**
  - **SMK-04:** Operator switches across all 4 tabs at default text size, tests an enlarged Dynamic Type size or long-label locale (e.g., German) for legible non-overlapping tabs (`BA-8`), and verifies VoiceOver localized tab labels and selected state (recording `MANUAL_REQUIRED` for any unexecuted step).
  - **SMK-05:** Operator scrolls **all four tabs** (`S02`, `S03`, `S04`, `S05`) to the bottom, confirms the **actual lowest rendered actionable item** on each tab clears the floating banner+menu stack and triggers its own handler (`BA-12`: `S02` last row/bell, `S03` lowest rendered source popup row or air-standard link → `S07`, `S04` daily AQI table → `S05` Air when present, `S05` lowest selectable station card when present), then notes current tab/place/scroll position, backgrounds to Home, and reopens TodayWeather to observe App Open (when eligible) plus exact tab/place/scroll/banner restoration (`PR-3`, `PR-4`). Distinguish legitimate suppression/no-fill from observed impressions.
  - Capture screenshots via `xcrun devicectl device capture screenshot --device "$IOS_UDID" --destination <path>`. If operator interaction is unavailable, record `MANUAL_REQUIRED` for interactive checks rather than claiming `PASS`.

## Gotchas

- **Ad click prohibition:** never send an Android tap anywhere inside the banner strip or App Open creative area. Keep vertical swipe start points in the upper-middle 35%–70% of the screen.
- **App Open probability and daily cap:** if `tw_app_open_enabled` is false, `tw_app_open_chance` draws a miss, or the daily cap (`tw_app_open_daily_cap`) is already exhausted on that device, App Open will legitimately not show (`AO-1`, `AO-3`, `AL-2`). Record that honestly as observed eligibility rather than marking it a crash or fabricating an impression.
- **Short-viewport banner omission (`BA-7`):** at very large text sizes or compact landscape heights where remaining viewport height drops below 360 pt/dp, omitting the banner is expected by spec, not a failure.
