# Startup and places (`SMK-01`, `SMK-02`)

Verifies cold launch from the home screen, expected build identity, first-use onboarding (`S01`) or saved-places management (`S02`), and Tier B upgrade state preservation on physical Android and iOS phones.

## Sub-features

- `SMK-01` **Cold launch and build identity:** confirms authorized device selection, installed package/bundle metadata, debuggable vs release build flag, and clean cold launch to a usable screen without crash.
- `SMK-02` **Onboarding and place management (`S01`, `S02`):** verifies start-page city selection (`S01`, which adds directly) or saved-places search (`S02`, where a search result opens unsaved per `#3180` and the header outline star saves it to the list), switching between saved places, removing only the temporary test place in edit mode, and Tier B preservation of pre-upgrade saved places, selected place, units, settings, alarms, and analytics choice across both upgrade and reboot.

## How to get to it (user POV)

- Cold launch from the Android app launcher (`net.wizardfactory.todayweather/.MainActivity`) or iOS Home Screen (`net.wizardfactory.todayweather`).
- Fresh install opens `S01` (Start page: access notice, search bar, city shortcuts, current-location button); existing installs open the configured startup tab (`S03` Hourly by default) with `S02` reachable from the Places tab or header search button.
- Reference contracts: [Android parity S01–S02](../../../../android/parity.md#start-and-places-s01-s02), [iOS parity S01–S02](../../../../ios/parity.md#start-and-places-s01-s02).

## Driving it with adb / devicectl

Preconditions: Doctor checks in `SKILL.md` passed, including `$OUT/<platform>/build-inputs.txt` confirming non-empty presence of required private build inputs by name/boolean/pass outcome only (never values); `$OUT/android/` and/or `$OUT/ios/` exist for in-scope platform(s); excluded devices filtered out. For **non-push Tier A** runs, confirm before `SMK-01` first launch that either (a) production push writes are blocked / isolated to a non-production push backend, **or** (b) the device holds **no stored push registration records (active or inactive), no stored/pending push token, and new push-token acquisition/delivery is disabled** during startup and the run (omitting Firebase config alone does not stop `POST /push-list` when stored records and a stored token exist, and even a fresh install with active Firebase/APNs token retrieval against production can acquire a first token on startup and send `PUT /push` to production); without that guarantee, block/isolate production push writes before launch.

- **Android `SMK-01` cold launch & capture (CLI):**
  ```sh
  if ! adb -s "$ANDROID_SERIAL" shell am force-stop net.wizardfactory.todayweather; then
    echo "BLOCKED: Android force-stop failed" >&2; exit 1
  fi
  if ! adb -s "$ANDROID_SERIAL" shell am start -W -n net.wizardfactory.todayweather/.MainActivity \
    > "$OUT/android/smk-01-launch.txt"; then
    echo "BLOCKED: Android cold launch failed" >&2; exit 1
  fi
  sleep 4
  if ! adb -s "$ANDROID_SERIAL" exec-out screencap -p > "$OUT/android/smk-01-launch.png"; then
    echo "BLOCKED: Android screenshot capture failed" >&2; exit 1
  fi
  ```
  Expected: `$OUT/android/smk-01-launch.txt` shows `Status: ok` and `LaunchState: COLD`, and `smk-01-launch.png` shows either `S01` (fresh install) or live weather on the startup tab without a crash dialog or blank screen.
- **Android `SMK-02` onboarding / places (CLI):**
  1. **Tier B FIRST (immediately after `SMK-01` cold launch, BEFORE switching, adding, or editing any place or setting):** compare the live selected place, saved-places list, units, settings, alarms, and analytics choice against `$OUT/android/baseline-before-upgrade.txt` recorded in `SKILL.md`'s **Tier B pre-upgrade gate** ([Android release runbook](../../../../docs/operations/android-release.md#5-device-gate)), and save `$OUT/android/tierb-post-upgrade-check.txt`. Never mark upgrade preservation `PASS` if the pre-upgrade baseline file is missing; repeat the comparison after rebooting the phone in `SMK-09`.
  2. **Fresh install (`S01`):** dismiss the access notice (`O01`) and tap a city shortcut or search result (which adds directly on `S01`) to reach `S03`; capture `$OUT/android/smk-02-start.png`.
  3. **Saved places (`S02`, after Tier B initial comparison):** open search and pick a temporary test city: per `#3180`, it opens on the weather tab as an **unsaved place** with an outline star in the header (not yet listed in `S02`). Tap the header outline star to save it, confirm its row appears in `S02` with loaded temperature/sky, switch back to an existing saved place, then enter edit mode (`편집`/`Edit`) and remove only the temporary test city. Capture `$OUT/android/smk-02-places.png`.
  Expected: Tier B preserves exact pre-upgrade state before any test mutation; unsaved search opens cleanly, header star saves into `S02`, selected city switches cleanly, and removing only the temporary city leaves prior saved places intact.
- **iOS `SMK-01` cold launch & capture (CLI):**
  ```sh
  if ! xcrun devicectl device process launch --terminate-existing --activate \
    --device "$IOS_UDID" net.wizardfactory.todayweather \
    > "$OUT/ios/smk-01-launch.txt"; then
    echo "BLOCKED: iOS cold launch failed" >&2; exit 1
  fi
  sleep 4
  if ! xcrun devicectl device capture screenshot --device "$IOS_UDID" --destination "$OUT/ios/smk-01-launch.png"; then
    echo "BLOCKED: iOS screenshot capture failed" >&2; exit 1
  fi
  ```
  Expected: process launches with a PID, stays running, and `smk-01-launch.png` renders `S01` or the startup weather tab cleanly.
- **iOS `SMK-02` onboarding / places (Guided manual + CLI capture):**
  1. **Tier B FIRST (immediately after `SMK-01` cold launch, BEFORE any place/setting mutation):** operator compares the live selected place, saved-places list, units, settings, alarms, and analytics choice against `$OUT/ios/baseline-before-upgrade.txt` recorded in `SKILL.md`'s **Tier B pre-upgrade gate** ([iOS Physical device acceptance](../../../../ios/README.md#physical-device-acceptance)). Do not mark `PASS` without pre-upgrade baseline evidence; repeat the comparison after rebooting the phone in `SMK-09`.
  2. **Onboarding / places (after Tier B initial comparison):** operator dismisses any first-launch notice/permission prompt. On `S01`, a shortcut or search adds directly; on `S02`, searching a temporary test city opens it **unsaved** (`#3180`), tapping the header outline star saves it to `S02`, switching places loads each city, and `S02` edit mode deletes only the temporary city.
  - Capture `$OUT/ios/smk-02-places.png` via `xcrun devicectl device capture screenshot --device "$IOS_UDID" --destination "$OUT/ios/smk-02-places.png"`. If operator interaction is unavailable, record `MANUAL_REQUIRED`.

## Gotchas

- **Never wipe existing user data:** do not run `pm clear`, `adb uninstall`, or `devicectl device uninstall app` to reach `S01` without explicit operator approval.
- **First-launch permission prompts:** location, notification, or ATT dialogs can cover the first screen after a fresh install; inspect the screenshot before sending taps so coordinates do not accidentally click an ad or deny a needed permission.
- **Tier B upgrade baseline:** record the complete pre-upgrade store state (version, exact saved places, selected place, units, settings, alarms, analytics choice) and release build provenance before installing the candidate, and compare both after upgrade and after reboot; place count alone is insufficient.
