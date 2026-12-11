# Settings and locales (`SMK-06`, `SMK-07`)

Verifies the side menu (`S06`), Korea-only nationwide/warning screens (`S10`–`S12`), and unit/theme round-trip (`S07`, `S08`) with clean restoration. Policy and push-safety rules live in [mobile-device-smoke.md](../../../../docs/operations/mobile-device-smoke.md).

## Sub-features

- `SMK-06` **Side menu and Korea-only pages (`S06`, `S10`, `S11`, `S12`, `BA-6`):** opening `S06` displays matching `versionName` and returns cleanly to the active tab; opening Weather Warnings (`S12`), Nationwide Weather (`S10`), and Nationwide Air (`S11`) renders live data and returns cleanly. (`BA-6` banner hiding over side menu and `S10`–`S12` is verified in `tier-a-ads` and `tier-b`, and `N/A` in `tier-a-core`.)
- `SMK-07` **Units and themes (`S07`, `S08`):** changing a theme and (when push-safe per `push-state.json` / tier rules) at least one unit updates `S03` immediately and restores cleanly to the prior settings.

## How to get to it (user POV)

- Open side menu (`S06`) from the top-left menu button (or left-edge swipe) on any weather tab.
- From `S06`, open Korea-only rows (`기상특보` `S12`, `전국날씨` `S10`, `전국미세먼지` `S11`), `단위` (`S07`), or `테마` (`S08`).
- Reference contracts: [Android parity S06–S08](../../../../android/parity.md#menu-and-settings-s06s08), [iOS parity S06–S08](../../../../ios/parity.md#menu-and-settings-s06s08), [issue-3246 BA-6](../../../../specs/issue-3246.md#bottom-area).

## Driving it with `adb` / `devicectl`

Preconditions: `SMK-03` passed on a KR location/region so `S10`–`S12` appear; record the phone's current unit and theme before changing them.

- **Android `SMK-06` side menu & Korea-only pages (CLI):**
  1. Tap top-left menu button to open `S06`; capture `$OUT/android/smk-06-menu.png` and verify `versionName` (plus banner hidden in `tier-a-ads`/`tier-b`).
  2. Open `전국날씨` (`S10`), wait 3 seconds, capture `$OUT/android/smk-06-nation.png`; confirm live map labels and zero tab bar/banner (`BA-6`), then press Back (`input keyevent KEYCODE_BACK`) and verify return.
  3. Repeat for `기상특보` (`S12`) and `전국미세먼지` (`S11`) as needed.
- **Android `SMK-07` unit & theme round-trip (CLI):**
  1. Confirm unit-toggle push safety from `$OUT/android/push-state.json` per [mobile-device-smoke.md](../../../../docs/operations/mobile-device-smoke.md#common-smoke-scenarios-smk-01--smk-09): safe when `tier-a-core` (`clean_for_non_push == true`), `tier-a-ads` (`no_alarm_records == true` or `--push-scope push`), or `tier-b`; otherwise mark unit toggle `NOT_RUN` and run theme only.
  2. Toggle one unit in `S07` → `S08` (e.g., °C → °F), return to `S03`, capture `$OUT/android/smk-07-unit.png`, and confirm displayed temperatures update.
  3. Toggle theme in `S06` → `S08`, return to `S03`, capture `$OUT/android/smk-07-theme.png`, and verify legible contrast and matching bar/hairline colors.
  4. Restore original unit (if changed) and theme and confirm `S03` matches starting appearance.
- **iOS `SMK-06` & `SMK-07` (Guided manual + CLI capture):**
  - Operator opens `S06`, checks version row, visits `S12`/`S10`/`S11`, toggles theme and (when push-safe per `$OUT/ios/push-state.json`) one unit, confirms `S03` reflection, and restores original settings.
  - Capture checkpoints via `devicectl device capture screenshot` into `$OUT/ios/`. Record `MANUAL_REQUIRED` if operator interaction is unavailable.

## Gotchas

- **Korea-only row gating:** `S10`–`S12` appear only when the app resolves region `KR`; on non-KR devices note that honestly instead of claiming `S10`–`S12` ran.
- **Unit changes re-post push settings (`B6`):** `onUnitsChanged` calls `POST /push-list` whenever stored alarm records exist; always respect `$OUT/<platform>/push-state.json` and restore original units.
- **Back-blocked loading (`B9`):** on `S10`/`S11`, the loading backdrop absorbs Back taps until map data settles.
