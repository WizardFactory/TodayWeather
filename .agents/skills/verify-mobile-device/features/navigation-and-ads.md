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

- **Android `SMK-04` tab switching and font-scale check (CLI):**
  1. Tap all 4 tabs from the bottom bar and capture `$OUT/android/smk-04-tabs-default.png`.
  2. Temporarily enlarge text (`adb -s "$ANDROID_SERIAL" shell settings put system font_scale 1.3`), wait 2 seconds, capture `$OUT/android/smk-04-tabs-font13.png`, then immediately restore the recorded baseline (`adb -s "$ANDROID_SERIAL" shell settings put system font_scale "$(cat "$OUT/android/font-scale-before.txt")"`).
  Expected: labels stay legible with zero overlap or broken tab height; the bar remains anchored at the bottom without shifting.
- **Android `SMK-05` scroll-to-bottom non-overlap & background return (CLI):**
  1. Scroll `S03` (and `S02`/`S04`/`S05`) to the very bottom using upward swipes (`input swipe <midX> <lowY> <midX> <highY> 350`), staying well above the banner strip, and capture `$OUT/android/smk-05-bottom.png`.
  2. Verify: full-width opaque bottom bar, 1 px hairline divider, fixed banner strip above the bar with an 8 dp gap, **no page content drawn under the banner or bar**, and Tier A shows a Google test banner (Tier B shows a real production banner and zero test banners).
  3. Press Home (`adb -s "$ANDROID_SERIAL" shell input keyevent KEYCODE_HOME`), wait 3 seconds, return to TodayWeather (`am start -n net.wizardfactory.todayweather/.MainActivity`), and capture `$OUT/android/smk-05-return.png`. If an App Open ad appears, close it via its close control (never the creative body) or Back when eligible and confirm the tab banner restores cleanly.
- **iOS `SMK-04` & `SMK-05` (Guided manual + CLI capture):**
  - Operator switches across all 4 tabs, scrolls `S03` to the bottom to verify the last row clears the floating banner+menu stack, optionally tests larger Dynamic Type or German locale, then backgrounds to Home and reopens TodayWeather to observe App Open / banner restoration.
  - Capture `$OUT/ios/smk-04-tabs.png` and `$OUT/ios/smk-05-bottom.png` via `devicectl device capture screenshot`. If operator interaction is unavailable, record `MANUAL_REQUIRED` for interactive checks while recording any directly observed `SMK-01` bottom-stack screenshot findings honestly.

## Gotchas

- **Ad click prohibition:** never send an Android tap anywhere inside the banner strip or App Open creative area. Keep vertical swipe start points in the upper-middle 35%–70% of the screen.
- **App Open probability and daily cap:** if `tw_app_open_enabled` is false, `tw_app_open_chance` draws a miss, or the daily cap (`tw_app_open_daily_cap`) is already exhausted on that device, App Open will legitimately not show (`AO-1`, `AO-3`, `AL-2`). Record that honestly as observed eligibility rather than marking it a crash or fabricating an impression.
- **Short-viewport banner omission (`BA-7`):** at very large text sizes or compact landscape heights where remaining viewport height drops below 360 pt/dp, omitting the banner is expected by spec, not a failure.
