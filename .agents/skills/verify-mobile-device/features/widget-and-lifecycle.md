# Widgets, notifications, and lifecycle (`SMK-08`, `SMK-09`, `OPT-01`, `OPT-02`)

Verifies home-screen widgets, safely scoped push notifications (`S09`), optional deep links/share hand-offs, post-run crash buffers, device state restoration, and repository cleanup hygiene.

## Sub-features

- `SMK-08` **Widgets and notifications (`S09`):** home-screen widget refresh and tap-to-place entry; live push alarm registration, delivery, tap navigation, and verified removal (required in Tier B and push-touching PRs; `N/A` or read-only UI check in Tier A non-push PRs).
- `SMK-09` **Stability, crash logs, restoration, and workspace hygiene:** zero app crashes in Android `logcat -b crash` and iOS `systemCrashLogs`, Tier B R8/reboot sanity check, restoration of all temporary device/app settings, and zero leftover private inputs in any checkout.
- `OPT-01` / `OPT-02` **Deep links and share sheet (optional):** run only when a PR touches entry links, widget intents, or sharing.

## How to get to it (user POV)

- Home screen widget on Android (Glance widget) or iOS (`WeatherWidget` / `net.wizardfactory.todayweather.todayext`): view refreshed temperature/location and tap to launch TodayWeather on that place.
- City notification settings (`S09`): tap the bell icon on a place row (`S02`) or weather header (`S03`/`S04`).
- Reference contracts: [Android release Device gate](../../../../docs/operations/android-release.md#5-device-gate), [iOS Physical device acceptance](../../../../ios/README.md#physical-device-acceptance).

## Driving it with adb / devicectl

Preconditions: `SMK-01`–`SMK-07` completed (or skipped with recorded reason); `$OUT/android/font-scale-before.txt` and `$OUT/ios/crash-files-before.txt` exist from Doctor.

- **Android & iOS `SMK-08` widgets and notifications (Guided manual + CLI evidence):**
  - **Widget:** confirm TodayWeather home-screen widget shows current weather and tapping it opens the app directly on that place without an App Open interruption (`E-8`). Capture `$OUT/android/smk-08-widget.png` or `$OUT/ios/smk-08-widget.png` if placed on the home screen; if no widget is placed and operator interaction is unavailable, record `MANUAL_REQUIRED`.
  - **Notifications (`S09`):**
    - *Tier A (non-push PR):* mark live push delivery `N/A` (or inspect `S09` and tap Cancel without saving so live server push registrations are untouched).
    - *Tier B or push PR:* add one distinguishable temporary alarm for a test city, confirm registration, receive the scheduled push, tap it to open that city, then delete the temporary alarm and verify removal.
- **Optional `OPT-01` (deep link) & `OPT-02` (share sheet):**
  - Android deep link test (when in scope): `adb -s "$ANDROID_SERIAL" shell am start -a android.intent.action.VIEW -d "todayweather://0" net.wizardfactory.todayweather` and capture screenshot.
  - iOS URL launch (when in scope): `xcrun devicectl device process openURL --device "$IOS_UDID" ...` or tap widget/link manually.
  - Share sheet (`OPT-02`): tap Share from `S03`, dismiss the OS share sheet, verify banner returns without spurious App Open (`E-9`).
- **Android `SMK-09` crash check & restore (CLI):**
  ```sh
  # Restore font scale recorded at Doctor
  ORIG_SCALE="$(cat "$OUT/android/font-scale-before.txt")"
  if [ -n "$ORIG_SCALE" ] && [ "$ORIG_SCALE" != "null" ]; then
    adb -s "$ANDROID_SERIAL" shell settings put system font_scale "$ORIG_SCALE"
  fi
  adb -s "$ANDROID_SERIAL" logcat -d -b crash | tee "$OUT/android/crash-logcat.txt"
  grep -E "FATAL EXCEPTION|net\.wizardfactory\.todayweather|ClassNotFoundException|NoSuchMethodError|NoSuchFieldError" \
    "$OUT/android/crash-logcat.txt" || echo "NO_APP_CRASH_IN_LOGCAT"
  ```
  Expected: zero app crashes (and zero R8 linkage errors in Tier B). On Tier B, also verify clean start after rebooting the phone.
- **iOS `SMK-09` crash check & restore (CLI):**
  ```sh
  xcrun devicectl device info files --device "$IOS_UDID" --domain-type systemCrashLogs \
    | tee "$OUT/ios/crash-files-after.txt"
  diff -u "$OUT/ios/crash-files-before.txt" "$OUT/ios/crash-files-after.txt" \
    | tee "$OUT/ios/crash-files-diff.txt" || true
  ```
  Expected: no new `TodayWeather` `.ips` crash file created during the run. If one appears, copy it to `$OUT/ios/` via `xcrun devicectl device copy from --device "$IOS_UDID" --domain-type systemCrashLogs --source <file> --destination "$OUT/ios/"` and mark `SMK-09` `FAIL`.
- **Workspace hygiene check (CLI):**
  ```sh
  test ! -e android/private.properties
  test ! -e android/app/google-services.json
  test ! -e ios/Private.xcconfig
  test ! -e ios/TodayWeather/GoogleService-Info.plist
  git status --short
  ```
  Expected: zero leftover private input files and clean `git status`. Confirm `$OUT/` artifacts still exist.

## Gotchas

- **Do not run destructive reset commands:** never use `devicectl device settings reset` or `pm clear` as cleanup.
- **Pre-existing crash buffer entries:** Android's `logcat -b crash` can contain older crashes from unrelated apps or earlier sessions; check timestamps and process/package names (`net.wizardfactory.todayweather`) before attributing a crash to this run.
- **Privacy in PR summaries:** never copy raw `systemCrashLogs`, `dumpsys`, push tokens, personal city names, UDIDs, or ADB serials into PR comments or tracked files.
