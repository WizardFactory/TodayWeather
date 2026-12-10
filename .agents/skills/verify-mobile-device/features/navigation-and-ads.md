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
  1. Verify `$OUT/android/font-scale-before.txt` contains a valid number or `null` (abort before mutating if empty or unreadable). Tap all 4 tabs from the bottom bar and capture `$OUT/android/smk-04-tabs-default.png`.
  2. Temporarily enlarge text (`adb -s "$ANDROID_SERIAL" shell settings put system font_scale 1.3`), wait 2 seconds, capture `$OUT/android/smk-04-tabs-font13.png`, then immediately restore the baseline using the same rule as `SMK-09`:
     ```sh
     ORIG_SCALE="$(tr -d '\r\n' < "$OUT/android/font-scale-before.txt")"
     if [ "$ORIG_SCALE" = "null" ]; then
       adb -s "$ANDROID_SERIAL" shell settings delete system font_scale
     else
       adb -s "$ANDROID_SERIAL" shell settings put system font_scale "$ORIG_SCALE"
     fi
     adb -s "$ANDROID_SERIAL" shell settings get system font_scale
     ```
  3. **Accessibility (TalkBack — Guided manual):** with TalkBack enabled (or inspected when authorized), verify each bottom tab announces its localized label and selected-tab state (`BA-8`). If TalkBack is not run in a CLI-only session, record that sub-check explicitly as `MANUAL_REQUIRED`.
  Expected: labels stay legible with zero truncation, overlap, or broken bar height (labels may wrap and the bar may grow per `BA-8`); the bar remains anchored at the bottom without shifting.
- **Android `SMK-05` scroll-to-bottom non-overlap, handler check, & background return (CLI):**
  1. Scroll **all four tabs** (`S02` Saved Places, `S03` Hourly, `S04` Daily, `S05` Air) to the very bottom using upward swipes (`input swipe <midX> <lowY> <midX> <highY> 350`), staying well above the banner strip, and capture `$OUT/android/smk-05-bottom-<tab>.png` for each tab.
  2. Tap the last actionable item above the bottom stack (outside the ad strip, e.g., the air-standard link at the bottom of `S03`) and confirm it runs its own handler (opens `S07`, not a tab switch or ad click; `BA-12`), then press Back.
  3. Verify visually: full-width opaque bottom bar, 1 px hairline divider, fixed banner strip above the bar with an 8 dp gap (when eligible under `BA-7`), **no page content drawn under the banner or bar**. Distinguish legitimate suppression (`BA-7`, Remote Config off) or no-fill from an observed fill: only mark ad-display verified when a Google test banner (Tier A) or production banner with zero test ads (Tier B) is actually visible in the screenshot.
  4. Record the current tab, place, and scroll position, press Home (`adb -s "$ANDROID_SERIAL" shell input keyevent KEYCODE_HOME`), wait 3 seconds, return to TodayWeather (`am start -W -n net.wizardfactory.todayweather/.MainActivity`), and capture `$OUT/android/smk-05-return.png`. If an App Open ad appears, close it via its close control (never the creative body), capture `$OUT/android/smk-05-after-app-open.png`, and confirm the **same tab, place, scroll position (`PR-3`), and banner (`PR-4`)** restore cleanly.
- **iOS `SMK-04` & `SMK-05` (Guided manual + CLI capture):**
  - **SMK-04:** Operator switches across all 4 tabs at default text size, tests an enlarged Dynamic Type size or long-label locale (e.g., German) for legible non-overlapping tabs (`BA-8`), and verifies VoiceOver localized tab labels and selected state (recording `MANUAL_REQUIRED` for any unexecuted step).
  - **SMK-05:** Operator scrolls **all four tabs** (`S02`, `S03`, `S04`, `S05`) to the bottom, confirms the last row/action clears the floating banner+menu stack and triggers its own handler (`BA-12`), then notes current tab/place/scroll position, backgrounds to Home, and reopens TodayWeather to observe App Open (when eligible) plus exact tab/place/scroll/banner restoration (`PR-3`, `PR-4`). Distinguish legitimate suppression/no-fill from observed impressions.
  - Capture screenshots via `xcrun devicectl device capture screenshot --device "$IOS_UDID" --destination <path>`. If operator interaction is unavailable, record `MANUAL_REQUIRED` for interactive checks rather than claiming `PASS`.

## Gotchas

- **Ad click prohibition:** never send an Android tap anywhere inside the banner strip or App Open creative area. Keep vertical swipe start points in the upper-middle 35%–70% of the screen.
- **App Open probability and daily cap:** if `tw_app_open_enabled` is false, `tw_app_open_chance` draws a miss, or the daily cap (`tw_app_open_daily_cap`) is already exhausted on that device, App Open will legitimately not show (`AO-1`, `AO-3`, `AL-2`). Record that honestly as observed eligibility rather than marking it a crash or fabricating an impression.
- **Short-viewport banner omission (`BA-7`):** at very large text sizes or compact landscape heights where remaining viewport height drops below 360 pt/dp, omitting the banner is expected by spec, not a failure.
