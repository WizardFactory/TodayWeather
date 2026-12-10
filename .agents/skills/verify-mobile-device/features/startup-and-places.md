# Startup and places (`SMK-01`, `SMK-02`)

Verifies cold launch from the home screen, expected build identity, first-use onboarding (`S01`) or saved-places management (`S02`), and Tier B upgrade state preservation on physical Android and iOS phones.

## Sub-features

- `SMK-01` **Cold launch and build identity:** confirms authorized device selection, installed package/bundle metadata, debuggable vs release build flag, and clean cold launch to a usable screen without crash.
- `SMK-02` **Onboarding and place management (`S01`, `S02`):** verifies start-page city selection or current-location lookup (`S01`), saved-places search/add/switch/delete (`S02`), and Tier B preservation of pre-upgrade saved places and selected place.

## How to get to it (user POV)

- Cold launch from the Android app launcher (`net.wizardfactory.todayweather/.MainActivity`) or iOS Home Screen (`net.wizardfactory.todayweather`).
- Fresh install opens `S01` (Start page: access notice, search bar, city shortcuts, current-location button); existing installs open the configured startup tab (`S03` Hourly by default) with `S02` reachable from the Places tab or header search button.
- Reference contracts: [Android parity S01–S02](../../../../android/parity.md#start-and-places-s01-s02), [iOS parity S01–S02](../../../../ios/parity.md#start-and-places-s01-s02).

## Driving it with adb / devicectl

Preconditions: Doctor checks in `SKILL.md` passed; `$OUT/android/` and `$OUT/ios/` exist; excluded devices filtered out.

- **Android `SMK-01` cold launch & capture (CLI):**
  ```sh
  adb -s "$ANDROID_SERIAL" shell am force-stop net.wizardfactory.todayweather
  adb -s "$ANDROID_SERIAL" shell am start -W -n net.wizardfactory.todayweather/.MainActivity \
    | tee "$OUT/android/smk-01-launch.txt"
  sleep 4
  adb -s "$ANDROID_SERIAL" exec-out screencap -p > "$OUT/android/smk-01-launch.png"
  ```
  Expected: `Status: ok`, `LaunchState: COLD`, and `smk-01-launch.png` shows either `S01` (fresh install) or live weather on the startup tab without a crash dialog or blank screen.
- **Android `SMK-02` onboarding / places (CLI):**
  - On `S01`, dismiss the access notice (`O01`) and tap a city shortcut or search bar (`input tap <x> <y>` measured from `smk-01-launch.png`) to reach `S03`; capture `$OUT/android/smk-02-places.png`.
  - On `S02` (Places tab), open search, add a temporary test city (or switch between saved cities), verify its row loads temperature/sky, then enter edit mode (`편집`/`Edit`) and remove only the temporary test city.
  Expected: selected city switches cleanly, weather loads for the added city, and removing the temporary city leaves prior saved places intact.
- **iOS `SMK-01` cold launch & capture (CLI):**
  ```sh
  xcrun devicectl device process launch --terminate-existing --activate \
    --device "$IOS_UDID" net.wizardfactory.todayweather \
    | tee "$OUT/ios/smk-01-launch.txt"
  sleep 4
  xcrun devicectl device capture screenshot --device "$IOS_UDID" --destination "$OUT/ios/smk-01-launch.png"
  ```
  Expected: process launches with a PID, stays running, and `smk-01-launch.png` renders `S01` or the startup weather tab cleanly.
- **iOS `SMK-02` onboarding / places (Guided manual + CLI capture):**
  - Operator dismisses any first-launch notice/permission prompt, adds a temporary test city via `S01` or `S02` search, switches to it, and deletes only the temporary city.
  - Capture `$OUT/ios/smk-02-places.png` via `devicectl device capture screenshot`. If operator interaction is unavailable, record `MANUAL_REQUIRED`.

## Gotchas

- **Never wipe existing user data:** do not run `pm clear`, `adb uninstall`, or `devicectl device uninstall app` to reach `S01` without explicit operator approval.
- **First-launch permission prompts:** location, notification, or ATT dialogs can cover the first screen after a fresh install; inspect the screenshot before sending taps so coordinates do not accidentally click an ad or deny a needed permission.
- **Tier B upgrade baseline:** record the store version and saved-place count before installing the upgrade so `SMK-02` can prove no place or alarm was lost.
