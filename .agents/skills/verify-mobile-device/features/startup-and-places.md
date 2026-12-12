# Startup and places (`SMK-01`, `SMK-02`)

Verifies quiescent cold launch, build identity, first-use onboarding (`S01`) or saved-places management (`S02`), and Tier B upgrade state preservation. Policy and tier rules live in [mobile-device-smoke.md](../../../../docs/operations/mobile-device-smoke.md).

## Sub-features

- `SMK-01` **Preflight, build inputs, and cold launch:** `mobile_smoke.py doctor` + `build-inputs` + `launch` verify authorized device identity, compiled live inputs, push-safety gates, and cold launch without crash.
- `SMK-02` **Onboarding and place management (`S01`, `S02`):** verifies start-page city selection (`S01`, adds directly) or saved-places search (`S02`, opens unsaved per `#3180` and saves via header outline star), tapping a saved place row in `S02` to navigate to that place's configured startup tab (`Hourly`/`Daily`/`Air`, falling back to `Hourly` when startup page is Saved Locations) after BOTH cancelling weather-header search AND leaving a focused search input and returning to `S02`, removing only the temporary test place, and Tier B preservation of pre-upgrade state across upgrade and reboot.

## How to get to it (user POV)

- Cold launch from launcher (`net.wizardfactory.todayweather/.MainActivity` on Android; `net.wizardfactory.todayweather` on iOS).
- Fresh install opens `S01`; existing installs open the configured startup tab (`S03` Hourly by default) with `S02` reachable from the Places tab or header search button.
- Reference contracts: [Android parity S01–S02](../../../../android/parity.md#start-and-places-s01-s02), [iOS parity S01–S02](../../../../ios/parity.md#start-and-places-s01-s02).

## Driving it with `mobile_smoke.py` / `adb` / `devicectl`

Preconditions: `mobile_smoke.py discover`, `doctor`, and `build-inputs` passed for the selected tier (`tier-a-core`, `tier-a-ads`, or `tier-b`).

- **Android `SMK-01` cold launch & capture (CLI):**
  ```sh
  python3 "$SMOKE" launch --platform android --serial "$ANDROID_SERIAL" --out "$OUT"
  ```
  Visually inspect `$OUT/android/smk-01-launch.png`: confirms `Status: ok`, `LaunchState: COLD`, and either `S01` or live startup weather without crash or blank screen.
- **Android `SMK-02` onboarding / places (CLI):**
  1. **Tier B FIRST (immediately after `SMK-01`, BEFORE any mutation):** compare live selected place, saved places, units, settings, alarms, and analytics choice against `$OUT/android/baseline-before-upgrade.txt` ([Android release runbook](../../../../docs/operations/android-release.md#5-device-gate)) and record `$OUT/android/tierb-post-upgrade-check.txt`. Repeat after reboot in `SMK-09`.
  2. **Fresh install (`S01`):** dismiss access notice (`O01`) and select a city shortcut or search result to reach `S03`; capture `$OUT/android/smk-02-start.png`.
  3. **Saved places (`S02`):** search a temporary test city (opens unsaved per `#3180`), tap header outline star to save it, confirm its row in `S02`, verify tapping a saved place row in `S02` navigates to that place's configured startup tab (`Hourly`/`Daily`/`Air`, falling back to `Hourly` when startup page is Saved Locations) after BOTH cancelling weather-header search AND leaving a focused search input and returning to `S02`, then delete only the temporary city in edit mode. Capture `$OUT/android/smk-02-places.png`.
- **iOS `SMK-01` cold launch & capture (CLI):**
  ```sh
  python3 "$SMOKE" launch --platform ios --udid "$IOS_UDID" --out "$OUT"
  ```
  Visually inspect `$OUT/ios/smk-01-launch.png`: confirms live `TodayWeather` process and clean rendering of `S01` or startup weather tab.
- **iOS `SMK-02` onboarding / places (Guided manual + CLI capture):**
  1. **Tier B FIRST (before any mutation):** operator compares live state against `$OUT/ios/baseline-before-upgrade.txt` ([iOS Physical device acceptance](../../../../ios/README.md#physical-device-acceptance)); repeat after reboot in `SMK-09`.
  2. **Onboarding / places:** operator dismisses any first-launch prompt, verifies `S01` direct add or `S02` unsaved search → header star save → tapping a saved place row in `S02` navigates to that place's configured startup tab (`Hourly`/`Daily`/`Air`, falling back to `Hourly` when startup page is Saved Locations) after BOTH cancelling weather-header search AND leaving a focused search input and returning to `S02` → delete only temporary city. Capture `$OUT/ios/smk-02-places.png` with `devicectl device capture screenshot`; record `MANUAL_REQUIRED` if operator interaction is unavailable.

## Gotchas

- **Never wipe existing user data:** do not run `pm clear`, `adb uninstall`, or `devicectl device uninstall app` without explicit per-action operator approval.
- **First-launch prompts:** inspect `smk-01-launch.png` before sending Android taps so location/notification/ATT dialogs do not misroute taps.
- **Tier B upgrade baseline:** place count alone is insufficient; verify exact saved places, selected place, units, settings, alarms, and analytics choice against `baseline-before-upgrade.txt`.
