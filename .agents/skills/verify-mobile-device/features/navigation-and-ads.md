# Navigation and ads (`SMK-04`, `SMK-05`)

Verifies the 4-destination bottom tab bar, locale/font-scale adaptation, and the `2.2.0+` banner and App Open placement rules (`BA-1`–`BA-12`, `PR-1`–`PR-5`) without ever clicking an ad. Policy and tier rules live in [mobile-device-smoke.md](../../../../docs/operations/mobile-device-smoke.md).

## Sub-features

- `SMK-04` **Bottom tab bar and adaptation (`BA-8`):** 4-tab switching (Hourly, Daily, Air, Places), legible labels/icons at default and enlarged font scale / long-label locale (e.g., German), and TalkBack/VoiceOver label/selected-state checks.
- `SMK-05` **Banner, App Open, and non-overlap (`BA-1`–`BA-12`, `PR-1`–`PR-5`):** **`N/A` in `tier-a-core`** (Firebase omitted). In `tier-a-ads` (Google test ads) and `tier-b` (production ads, zero test ads), verifies Android fixed banner strip above full-width opaque bottom bar, iOS reserved banner strip above floating translucent tab menu, 4-tab `BA-12` lowest actionable item clearance, and App Open background return restoration (`PR-3`, `PR-4`).

## How to get to it (user POV)

- Tap all 4 bottom tabs and scroll each tab (`S02`, `S03`, `S04`, `S05`) to the very bottom.
- Enlarge system font scale (Android `mobile_smoke.py font-scale` / iOS Dynamic Type) or switch to a long-label locale to inspect tab fit.
- Send app to Home and return to observe eligible App Open behavior.
- Reference contract: [issue-3246 spec](../../../../specs/issue-3246.md#bottom-area).

## Driving it with `mobile_smoke.py` / `adb` / `devicectl`

Preconditions: `SMK-03` passed; `mobile_smoke.py doctor` baseline recorded. **Never tap inside any ad view.**

- **Android `SMK-04` tab switching, font-scale, & accessibility (CLI + Guided manual):**
  1. Tap all 4 tabs and capture `$OUT/android/smk-04-tabs-default.png`.
  2. Enlarge text, capture `$OUT/android/smk-04-tabs-font13.png`, and immediately restore via per-device leased `font-scale`:
     ```sh
     python3 "$SMOKE" font-scale --serial "$ANDROID_SERIAL" --phase smk-04 --set 1.3 --out "$OUT"
     # wait 2s, capture $OUT/android/smk-04-tabs-font13.png, then restore:
     python3 "$SMOKE" font-scale --serial "$ANDROID_SERIAL" --phase smk-04 --restore --out "$OUT"
     ```
  3. **Accessibility (TalkBack — Guided manual):** verify each bottom tab announces its localized label and selected-tab state (`BA-8`), or record `MANUAL_REQUIRED`.
- **Android `SMK-05` scroll-to-bottom non-overlap, per-tab `BA-12` handlers, & background return (CLI; `N/A` in `tier-a-core`):**
  1. Scroll **all four tabs** (`S02`, `S03`, `S04`, `S05`) to the very bottom using upward swipes starting well above the banner strip; capture `$OUT/android/smk-05-bottom-<tab>.png`.
  2. Verify the **actual lowest rendered actionable item** above the bottom stack on **each** tab and record each tab explicitly (`BA-12`; record `NOT_RUN` for any unchecked tab):
     - `S02` Saved Places: tap bottom saved-place row or its bell icon (`S09`).
     - `S03` Hourly: tap whichever actionable row is rendered lowest (forecast attribution popup row or air-standard link `한국환경공단 >` → `S07`), then return.
     - `S04` Daily: tap daily AQI/dust table → `S05` Air when present in the live response; if absent (ends at static 3-day grid), record `no daily AQI table present in live response; static bottom grid clears banner`.
     - `S05` Air: tap lowest selectable station card (`측정소`) when present (else bottom air-standard link → `S07`).
  3. Visually confirm full-width opaque bottom bar, 1 px hairline divider, fixed banner strip with 8 dp gap (when eligible under `BA-7`), zero content under the strip, and Google test banner (Tier A-Ads) vs production banner with zero test ads (Tier B). Distinguish suppression/no-fill from observed impressions.
  4. Record current tab/place/scroll position, press Home (`adb -s "$ANDROID_SERIAL" shell input keyevent KEYCODE_HOME`), wait 3 seconds, reopen (`am start -W -n net.wizardfactory.todayweather/.MainActivity`), and capture `$OUT/android/smk-05-return.png`. If App Open appears, close via its close button (never the creative body), capture `$OUT/android/smk-05-after-app-open.png`, and confirm exact tab, place, scroll position (`PR-3`), and banner (`PR-4`) restore cleanly.
- **iOS `SMK-04` & `SMK-05` (Guided manual + CLI capture):**
  - **SMK-04:** Operator tests 4-tab switching, enlarged Dynamic Type / long-label locale (`BA-8`), and VoiceOver tab labels/selected state (recording `MANUAL_REQUIRED` for unexecuted steps).
  - **SMK-05 (`N/A` in `tier-a-core`):** Operator scrolls all 4 tabs to the bottom, exercises each tab's lowest rendered actionable item (`BA-12`), backgrounds to Home, and reopens TodayWeather to verify App Open (when eligible) and `PR-3`/`PR-4` restoration. Capture screenshots via `devicectl device capture screenshot`; record `MANUAL_REQUIRED` if operator interaction is unavailable.

## Gotchas

- **Ad click prohibition:** never tap inside the banner strip or App Open creative body. Keep Android vertical swipe start points in the upper-middle 35%–70% of the screen.
- **App Open eligibility:** `tw_app_open_enabled`, `tw_app_open_chance`, and `tw_app_open_daily_cap` may legitimately suppress App Open (`AO-1`, `AO-3`, `AL-2`); record observed eligibility honestly.
- **Short-viewport banner omission (`BA-7`):** omitting the banner when remaining viewport height drops below 360 pt/dp at large text sizes or compact heights is expected by spec.
