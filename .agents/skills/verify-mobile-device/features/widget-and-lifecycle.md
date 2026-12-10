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

Preconditions: `SMK-01`–`SMK-07` completed (or skipped with recorded reason). Each platform's cleanup requires only that platform's Doctor baseline files: `$OUT/android/font-scale-before.txt` and `$OUT/android/run-start-time.txt` when Android is in scope; `$OUT/ios/crash-files-before.txt` when iOS is in scope.

- **Android & iOS `SMK-08` widgets and notifications (Guided manual + CLI evidence):**
  Record **widget** and **live push (`S09`)** outcomes separately so an `N/A` push scope never hides an unexecuted widget check.
  - **Widget:** confirm TodayWeather home-screen widget shows current weather and tapping it opens the app directly on that place without an App Open interruption when the route arrives within the `E-8` settle period (Android: before activity resume; iOS: within 500 ms after scene activation; a later route is treated as an ordinary entry per `E-8`). Capture `$OUT/android/smk-08-widget.png` or `$OUT/ios/smk-08-widget.png` if placed on the home screen; if no widget is placed and operator interaction is unavailable, record `MANUAL_REQUIRED`.
  - **Notifications (`S09`):**
    - *Tier A (non-push PR):* mark live push delivery `N/A` (or inspect `S09` and tap Cancel without saving so live server push registrations are untouched).
    - *Tier B or push PR:* add one distinguishable temporary alarm for a test city, confirm registration, receive the scheduled push, tap it to open that city, then delete the temporary alarm and verify removal.
- **Optional `OPT-01` (deep link) & `OPT-02` (share sheet):**
  Choose a target destination **different** from the currently displayed screen so route navigation and `E-8` App Open behavior are both independently observable.
  - Android deep link test (when in scope): `adb -s "$ANDROID_SERIAL" shell am start -a android.intent.action.VIEW -d "todayweather://<non-current-place-index>" net.wizardfactory.todayweather` (or a supported `https://link.todayweather.ai/place/<non-current-slug>` link) and capture screenshot (verify the target place opens and `E-8`: route before resume suppresses App Open).
  - iOS URL launch (when in scope): use an iOS-supported URL targeting a non-current place — `todayweather://widget?place=<place-id>` (`WidgetSharing.Link`, NOT Android's `todayweather://N`) or a Universal Link such as `https://link.todayweather.ai/place/<non-current-slug>` (`DeepLink.swift`) — via `xcrun devicectl device process openURL --device "$IOS_UDID" "todayweather://widget?place=<place-id>"` (fall back to Guided manual if locked/prompted); verify navigation to the target place and `E-8` (route within 500 ms after scene activation suppresses App Open; later arrival is an ordinary entry).
  - Share sheet (`OPT-02`): tap Share from `S03`, dismiss the OS share sheet, verify banner returns without spurious App Open (`E-9`).
- **Android `SMK-09` crash/ANR check & restore (CLI; safe under both `/bin/sh` and `/bin/sh -e`):**
  ```sh
  # Restore font scale recorded at Doctor (identical validated rule to SMK-04)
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

  # Collect crash & ANR logs since device-clock run-start-time.txt (failure => BLOCKED)
  if [ ! -f "$OUT/android/run-start-time.txt" ]; then
    echo "BLOCKED: missing Android Doctor run-start-time.txt" >&2; exit 1
  fi
  RUN_START_TS="$(tr -d '\r\n' < "$OUT/android/run-start-time.txt")"
  if [ -z "$RUN_START_TS" ]; then
    echo "BLOCKED: empty Android run-start-time.txt" >&2; exit 1
  fi
  if ! adb -s "$ANDROID_SERIAL" logcat -d -b crash -T "$RUN_START_TS" > "$OUT/android/crash-logcat.txt"; then
    echo "BLOCKED: failed to collect Android crash logcat" >&2; exit 1
  fi
  if ! adb -s "$ANDROID_SERIAL" logcat -d -b events -T "$RUN_START_TS" > "$OUT/android/events-logcat.txt"; then
    echo "BLOCKED: failed to collect Android events logcat" >&2; exit 1
  fi
  if grep -E "net\.wizardfactory\.todayweather" "$OUT/android/crash-logcat.txt" > "$OUT/android/crash-matches.txt"; then
    CRASH_RC=0
  else
    CRASH_RC=$?
  fi
  if grep -E "am_anr.*net\.wizardfactory\.todayweather" "$OUT/android/events-logcat.txt" > "$OUT/android/anr-matches.txt"; then
    ANR_RC=0
  else
    ANR_RC=$?
  fi
  if [ "$CRASH_RC" -ge 2 ] || [ "$ANR_RC" -ge 2 ]; then
    echo "BLOCKED: grep error while inspecting Android logs" >&2; exit 1
  fi
  if [ "$CRASH_RC" -eq 0 ] || [ "$ANR_RC" -eq 0 ]; then
    echo "FAIL: TodayWeather crash or ANR detected during run window" >&2; exit 1
  fi
  echo "NO_APP_CRASH_OR_ANR_IN_LOGCAT"
  ```
  Expected: every collection/restore command exits `0`, `AFTER_SCALE` equals `ORIG_SCALE`, and zero TodayWeather crashes or `am_anr` entries exist since `$OUT/android/run-start-time.txt` (device clock). On Tier B, also inspect any TodayWeather trace for `ClassNotFoundException`/`NoSuchMethodError`/`NoSuchFieldError`, reboot the phone, relaunch TodayWeather, and re-verify preserved state against `$OUT/android/baseline-before-upgrade.txt`.
- **iOS `SMK-09` crash check & restore (CLI; safe under both `/bin/sh` and `/bin/sh -e`):**
  ```sh
  if [ ! -f "$OUT/ios/crash-files-before.txt" ]; then
    echo "BLOCKED: missing iOS Doctor baseline crash-files-before.txt" >&2; exit 1
  fi
  if ! xcrun devicectl device info files --device "$IOS_UDID" --domain-type systemCrashLogs \
    > "$OUT/ios/crash-files-after.txt"; then
    echo "BLOCKED: failed to collect iOS systemCrashLogs" >&2; exit 1
  fi
  if diff -u "$OUT/ios/crash-files-before.txt" "$OUT/ios/crash-files-after.txt" \
    > "$OUT/ios/crash-files-diff.txt"; then
    DIFF_RC=0
  else
    DIFF_RC=$?
  fi
  if [ "$DIFF_RC" -ge 2 ]; then
    echo "BLOCKED: crash-log diff failed (exit $DIFF_RC)" >&2; exit 1
  fi
  # Match ONLY newly added (+) TodayWeather or WeatherWidget .ips entries (ignores '-', context, '+++', and '.ips.synced')
  if grep -iE '^\+([^+].*)?(TodayWeather|WeatherWidget)[^/]*\.ips([[:space:]]|$)' "$OUT/ios/crash-files-diff.txt" \
    > "$OUT/ios/new-app-crashes.txt"; then
    GREP_RC=0
  else
    GREP_RC=$?
  fi
  if [ "$GREP_RC" -ge 2 ]; then
    echo "BLOCKED: grep error while inspecting iOS crash diff" >&2; exit 1
  fi
  if [ "$GREP_RC" -eq 0 ]; then
    echo "FAIL: new TodayWeather/WeatherWidget iOS crash file detected" >&2; exit 1
  fi
  echo "NO_NEW_TODAYWEATHER_IOS_CRASH"
  ```
  Expected: collection exits `0`, `diff` exits `0` or `1`, `grep` exits `1`, and no new `TodayWeather` or `WeatherWidget` `.ips` crash file was created during the run (Watch targets remain out of scope). If one appears, copy it to `$OUT/ios/` via `xcrun devicectl device copy from --device "$IOS_UDID" --domain-type systemCrashLogs --source <file> --destination "$OUT/ios/"` and mark `SMK-09` `FAIL`. On Tier B, reboot the phone, relaunch TodayWeather, and re-verify preserved state against `$OUT/ios/baseline-before-upgrade.txt` ([iOS Physical device acceptance](../../../../ios/README.md#physical-device-acceptance)).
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
