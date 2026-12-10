# Settings and locales (`SMK-06`, `SMK-07`)

Verifies the side menu (`S06`), Korea-only nationwide/warning screens (`S10`–`S12`) covering the tabs without showing a tab banner (`BA-6`), and unit/theme changes (`S07`, `S08`) with clean restoration.

## Sub-features

- `SMK-06` **Side menu and Korea-only pages (`S06`, `S10`, `S11`, `S12`, `BA-6`):** opening the side menu hides the banner cleanly; closing it restores the tab and banner; opening Weather Warnings (`S12`), Nationwide Weather (`S10`), and Nationwide Air (`S11`) renders live data with zero tab banner while over the tabs and returns cleanly to the previous tab.
- `SMK-07` **Units and themes (`S07`, `S08`):** changing a unit (e.g., °C → °F) and theme (e.g., Light → Dark or Photo) updates the weather view immediately and restores cleanly to the user's prior settings.

## How to get to it (user POV)

- Open the side menu (`S06`) from the top-left menu button on any weather tab (or swipe from the left edge).
- From `S06`, open Korea-only rows (`기상특보` `S12`, `전국날씨` `S10`, `전국미세먼지` `S11`), `단위` (`S07`), or `테마` (`S08`).
- Reference contracts: [Android parity S06–S08](../../../../android/parity.md#menu-and-settings-s06s08), [iOS parity S06–S08](../../../../ios/parity.md#menu-and-settings-s06s08), [issue-3246 BA-6](../../../../specs/issue-3246.md#bottom-area).

## Driving it with adb / devicectl

Preconditions: `SMK-03` passed on a Korea location/region so `S10`–`S12` menu rows are visible; record the phone's current unit and theme before changing them.

- **Android `SMK-06` side menu & Korea-only pages (CLI):**
  1. Tap the top-left menu button (measured from `smk-03-hourly.png`) to open `S06`; capture `$OUT/android/smk-06-menu.png` and verify the banner is hidden and the version row matches `versionName`.
  2. Tap `전국날씨` (`S10`), wait 3 seconds, capture `$OUT/android/smk-06-nation.png`; verify live nationwide map labels render and **no tab bar or banner appears** (`BA-6`). Press Back (`input keyevent KEYCODE_BACK`) and verify return to the prior tab with banner restored.
  3. Repeat for `기상특보` (`S12`) and `전국미세먼지` (`S11`) as needed for full coverage; capture PNGs inside `$OUT/android/`.
- **Android `SMK-07` unit & theme round-trip (CLI):**
  1. **Push-safety check before unit toggle (`B6`):** changing units triggers `PushSync.updateUnits()` (`POST /push-list`) whenever **any stored push registration record (active or inactive)** and a stored push token exist (`PushRegistration.kt` / `PushRegistration.swift`), even if live Firebase token lookup returns `null`, and active Firebase/APNs token delivery against production can send `PUT /push` even with zero alarm records. In **Tier A when live push is out of scope**, run step 2 only when either (a) production push writes are blocked / isolated to a non-production push backend, **or** (b) the device holds **no stored push registration records (active or inactive), no stored/pending push token, and disabled new-token acquisition/delivery**; if uncertain, mark the unit sub-check `NOT_RUN` (`avoiding live push write`) and run step 3 (theme toggle) only.
  2. Open `S06` → `단위설정` (`S07`) → Temperature (`S08`), switch unit (e.g., °C → °F), return to `S03`, capture `$OUT/android/smk-07-unit.png`, and confirm displayed temperatures reflect the chosen unit.
  3. Open `S06` → Theme (`S08`), switch to Dark (or alternate theme), return to `S03`, capture `$OUT/android/smk-07-theme.png`, and verify legible contrast and matching hairline/bar colors.
  4. Restore the original unit (if changed in step 2) and theme via `S06`/`S07`/`S08` and confirm `S03` matches the starting appearance.
- **iOS `SMK-06` & `SMK-07` (Guided manual + CLI capture):**
  - Operator opens the side menu (`S06`), checks version row, visits `S12`/`S10`/`S11` (confirming zero banner over pages), toggles one theme and — subject to the same Tier A push-safety rule above (isolated/blocked production push writes, OR zero stored push registration records active/inactive, no stored/pending push token, and disabled new-token acquisition/delivery) — toggles one unit, confirms reflection on `S03`, and restores the original settings.
  - Capture checkpoints via `xcrun devicectl device capture screenshot --device "$IOS_UDID" --destination <path>` into `$OUT/ios/`. If operator interaction is unavailable, record `MANUAL_REQUIRED`.

## Gotchas

- **Korea-only row gating:** `S10`, `S11`, and `S12` rows only appear in `S06` when the app resolves region `KR` (or Korean locale/region rules per parity); if the phone is set to a non-KR region, note that honestly instead of claiming `S10`–`S12` ran.
- **Unit changes re-post push settings (`B6`):** changing units reloads weather and, whenever any stored push registration record (active or inactive) and a stored push token exist (even without live Firebase token retrieval), sends `POST /push-list` via `PushSync.updateUnits()` (`PushRegistration.kt` / `PushRegistration.swift`). Never toggle units against production on a phone with stored push records/token during a Tier A non-push run; always restore the user's original unit choice when tested.
- **Back-blocked loading (`B9`):** on `S10`/`S11`, the loading backdrop intentionally absorbs Back taps until the request finishes; wait for map data to settle before pressing Back.
