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
  Choose a target destination **different** from the currently displayed screen so route navigation is independently observable, and record URL navigation and `E-8` App Open suppression **separately**. To verify `E-8` suppression, trigger the URL from a **cold launch (`E-1`) or full background return (`E-2`)** (send the app to Home or terminate it first) so an ordinary entry would otherwise be an App Open opportunity; if App Open eligibility cannot be confirmed, record `E-8` suppression as unverified/`NOT_RUN` rather than `PASS`.
  - Android deep link test (when in scope): `adb -s "$ANDROID_SERIAL" shell am start -a android.intent.action.VIEW -d "todayweather://<non-current-place-index>" net.wizardfactory.todayweather` (or a supported `https://link.todayweather.ai/place/<non-current-slug>` link) and capture screenshot.
  - iOS URL launch (when in scope): use an iOS-supported URL targeting a non-current place — `todayweather://widget?place=<place-id>` (`WidgetSharing.Link`, NOT Android's `todayweather://N`) or a Universal Link such as `https://link.todayweather.ai/place/<non-current-slug>` (`DeepLink.swift`) — via `xcrun devicectl device process openURL --device "$IOS_UDID" "todayweather://widget?place=<place-id>"` (fall back to Guided manual if locked/prompted); verify navigation and `E-8` (route within 500 ms after scene activation suppresses App Open; later arrival is an ordinary entry).
  - Share sheet (`OPT-02`): tap Share from `S03`, dismiss the OS share sheet, verify banner returns without spurious App Open (`E-9`).
- **Android `SMK-09` restore, crash/ANR check, & Tier B post-reboot check (CLI; safe under both `/bin/sh` and `/bin/sh -e`):**
  First restore any temporary app mutations (theme, units, temporary places/alarms, and return selected place to the recorded baseline selected place), then run:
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

  # Collect crash & ANR logs since device-clock window into phase-scoped files (default: pre-reboot; Tier B post-reboot uses SMOKE_PHASE=post-reboot)
  PHASE="${SMOKE_PHASE:-pre-reboot}"
  if [ "$PHASE" = "post-reboot" ]; then
    TS_FILE="$OUT/android/reboot-start-time.txt"
  else
    TS_FILE="$OUT/android/run-start-time.txt"
  fi
  if [ ! -f "$TS_FILE" ]; then
    echo "BLOCKED: missing Android timestamp file: $TS_FILE" >&2; exit 1
  fi
  RUN_START_TS="$(tr -d '\r\n' < "$TS_FILE")"
  if [ -z "$RUN_START_TS" ]; then
    echo "BLOCKED: empty Android timestamp file: $TS_FILE" >&2; exit 1
  fi
  if ! adb -s "$ANDROID_SERIAL" logcat -d -b crash -T "$RUN_START_TS" > "$OUT/android/crash-logcat-${PHASE}.txt"; then
    echo "BLOCKED: failed to collect Android crash logcat ($PHASE)" >&2; exit 1
  fi
  if ! adb -s "$ANDROID_SERIAL" logcat -d -b events -T "$RUN_START_TS" > "$OUT/android/events-logcat-${PHASE}.txt"; then
    echo "BLOCKED: failed to collect Android events logcat ($PHASE)" >&2; exit 1
  fi
  if grep -E "net\.wizardfactory\.todayweather" "$OUT/android/crash-logcat-${PHASE}.txt" > "$OUT/android/crash-matches-${PHASE}.txt"; then
    CRASH_RC=0
  else
    CRASH_RC=$?
  fi
  if grep -E "am_anr.*net\.wizardfactory\.todayweather" "$OUT/android/events-logcat-${PHASE}.txt" > "$OUT/android/anr-matches-${PHASE}.txt"; then
    ANR_RC=0
  else
    ANR_RC=$?
  fi
  if [ "$CRASH_RC" -ge 2 ] || [ "$ANR_RC" -ge 2 ]; then
    echo "BLOCKED: grep error while inspecting Android logs ($PHASE)" >&2; exit 1
  fi
  if [ "$CRASH_RC" -eq 0 ] || [ "$ANR_RC" -eq 0 ]; then
    echo "FAIL: TodayWeather crash or ANR detected during $PHASE window" >&2; exit 1
  fi
  echo "NO_APP_CRASH_OR_ANR_IN_LOGCAT ($PHASE)"
  ```
  Expected: every collection/restore command exits `0`, `AFTER_SCALE` equals `ORIG_SCALE`, and zero TodayWeather crashes or `am_anr` entries exist in `$OUT/android/crash-logcat-${PHASE}.txt` / `events-logcat-${PHASE}.txt`.
  - **Tier B post-reboot check (after temporary changes are restored and `pre-reboot` logs are saved):** reboot the phone, record the post-reboot device-clock timestamp (`RAW_REBOOT_TS="$(adb -s "$ANDROID_SERIAL" shell 'date "+%m-%d %H:%M:%S.000"')" && printf '%s\n' "$RAW_REBOOT_TS" | tr -d '\r' > "$OUT/android/reboot-start-time.txt"`), cold-launch TodayWeather, re-verify preserved state against `$OUT/android/baseline-before-upgrade.txt`, and re-run the crash/ANR block above with `SMOKE_PHASE=post-reboot` (preserving `*-pre-reboot.txt` untouched and checking for R8 `ClassNotFoundException`/`NoSuchMethodError`/`NoSuchFieldError`).
- **iOS `SMK-09` restore, crash check, & Tier B post-reboot check (CLI; safe under both `/bin/sh` and `/bin/sh -e`):**
  First restore any temporary manual changes (Dynamic Type, locale, theme, units, temporary places/alarms, and baseline selected place), then compare normalized `TodayWeather-*.ips` and `WeatherWidget-*.ips` filename sets into phase-scoped files (`SMOKE_PHASE=pre-reboot` by default; `SMOKE_PHASE=post-reboot` after Tier B reboot, preserving pre-reboot files untouched):
  ```sh
  PHASE="${SMOKE_PHASE:-pre-reboot}"
  if [ ! -f "$OUT/ios/crash-files-before.txt" ]; then
    echo "BLOCKED: missing iOS Doctor baseline crash-files-before.txt" >&2; exit 1
  fi
  if ! xcrun devicectl device info files --device "$IOS_UDID" --domain-type systemCrashLogs \
    > "$OUT/ios/crash-files-after-${PHASE}.txt"; then
    echo "BLOCKED: failed to collect iOS systemCrashLogs ($PHASE)" >&2; exit 1
  fi
  if ! awk '$1 ~ /^(TodayWeather|WeatherWidget)-[^\/]*\.ips$/ { print $1 }' "$OUT/ios/crash-files-before.txt" \
    > "$OUT/ios/crash-names-before.raw"; then
    echo "BLOCKED: failed to parse iOS baseline crash list" >&2; exit 1
  fi
  if ! LC_ALL=C sort -u "$OUT/ios/crash-names-before.raw" > "$OUT/ios/crash-names-before.txt"; then
    echo "BLOCKED: failed to sort iOS baseline crash list" >&2; exit 1
  fi
  if ! awk '$1 ~ /^(TodayWeather|WeatherWidget)-[^\/]*\.ips$/ { print $1 }' "$OUT/ios/crash-files-after-${PHASE}.txt" \
    > "$OUT/ios/crash-names-after-${PHASE}.raw"; then
    echo "BLOCKED: failed to parse iOS post-run crash list ($PHASE)" >&2; exit 1
  fi
  if ! LC_ALL=C sort -u "$OUT/ios/crash-names-after-${PHASE}.raw" > "$OUT/ios/crash-names-after-${PHASE}.txt"; then
    echo "BLOCKED: failed to sort iOS post-run crash list ($PHASE)" >&2; exit 1
  fi
  if ! LC_ALL=C comm -13 "$OUT/ios/crash-names-before.txt" "$OUT/ios/crash-names-after-${PHASE}.txt" \
    > "$OUT/ios/new-app-crashes-${PHASE}.txt"; then
    echo "BLOCKED: failed to compare iOS crash filename sets ($PHASE)" >&2; exit 1
  fi
  if [ -s "$OUT/ios/new-app-crashes-${PHASE}.txt" ]; then
    echo "FAIL: new TodayWeather/WeatherWidget iOS crash file detected ($PHASE)" >&2; exit 1
  fi
  echo "NO_NEW_TODAYWEATHER_IOS_CRASH ($PHASE)"
  ```
  Expected: collection, normalization, and set-difference commands exit `0`, and `$OUT/ios/new-app-crashes-${PHASE}.txt` is empty (Watch targets remain out of scope). If any new file appears, copy it to `$OUT/ios/` via `xcrun devicectl device copy from --device "$IOS_UDID" --domain-type systemCrashLogs --source <file> --destination "$OUT/ios/"` and mark `SMK-09` `FAIL`.
  - **Tier B post-reboot check (after temporary changes are restored and `pre-reboot` crash logs are saved):** reboot the phone, unlock and launch TodayWeather, re-verify preserved state against `$OUT/ios/baseline-before-upgrade.txt` ([iOS Physical device acceptance](../../../../ios/README.md#physical-device-acceptance)), and re-run the block above with `SMOKE_PHASE=post-reboot` so `*-post-reboot.txt` evidence is saved alongside `*-pre-reboot.txt`.
- **Workspace and build-export hygiene check (CLI; safe under both `/bin/sh` and `/bin/sh -e`, preserves spaces and glob characters):**
  Pass every Git checkout/worktree used as an individual double-quoted positional argument (defaults to `"."` when no arguments are passed), and pass every non-Git Android Tier B release export created via `export_candidate.py` ([Android release runbook](../../../../docs/operations/android-release.md#4-build-and-sign)) via repeatable `--export "$BUILD"` arguments in the same invocation (e.g., `set -- "." --export "$BUILD1" --export "$BUILD2"` before running). Leave `PRIVATE` set if a temporary `$PRIVATE` staging directory was used so its removal is verified before `WORKSPACE_HYGIENE_OK` prints:
  ```sh
  WT_COUNT=0
  EXP_COUNT=0
  if [ "$#" -eq 0 ]; then
    set -- "."
  fi
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --export)
        if [ "$#" -lt 2 ]; then
          echo "BLOCKED: --export requires a directory path" >&2; exit 1
        fi
        EXP="$2"
        shift 2
        EXP_COUNT=$((EXP_COUNT + 1))
        if [ -z "$EXP" ] || [ ! -d "$EXP" ]; then
          echo "BLOCKED: Android build export directory not found: $EXP" >&2; exit 1
        fi
        for REL in \
          android/private.properties \
          android/app/google-services.json \
          private.properties \
          app/google-services.json; do
          if [ -e "$EXP/$REL" ]; then
            echo "FAIL: leftover private input present in build export: $EXP/$REL" >&2; exit 1
          fi
        done
        ;;
      *)
        WT="$1"
        shift
        WT_COUNT=$((WT_COUNT + 1))
        if [ -z "$WT" ] || ! TOP="$(git -C "$WT" rev-parse --show-toplevel)"; then
          echo "BLOCKED: not a git worktree: $WT" >&2; exit 1
        fi
        for REL in \
          android/private.properties \
          android/app/google-services.json \
          ios/Private.xcconfig \
          ios/TodayWeather/GoogleService-Info.plist; do
          if [ -e "$TOP/$REL" ]; then
            echo "FAIL: leftover private input present: $TOP/$REL" >&2; exit 1
          fi
        done
        if ! GIT_ST="$(git -C "$TOP" status --short)"; then
          echo "BLOCKED: git status failed in $TOP" >&2; exit 1
        fi
        if [ -n "$GIT_ST" ]; then
          echo "FAIL: dirty working tree in $TOP" >&2; exit 1
        fi
        ;;
    esac
  done
  if [ "$WT_COUNT" -eq 0 ]; then
    echo "BLOCKED: at least one Git build worktree must be checked" >&2; exit 1
  fi
  if [ -n "${PRIVATE:-}" ] && [ -e "$PRIVATE" ]; then
    echo "FAIL: temporary PRIVATE staging directory still exists: $PRIVATE" >&2; exit 1
  fi
  echo "WORKSPACE_HYGIENE_OK ($WT_COUNT worktree(s), $EXP_COUNT export(s))"
  ```
  Expected: zero leftover private input files in every checked Git build worktree and every `--export` Android Tier B build export directory, temporary `$PRIVATE` staging directory removed when set, and clean `git status --short` in each worktree — all verified before `WORKSPACE_HYGIENE_OK` prints. Confirm `$OUT/` artifacts still exist.

## Gotchas

- **Do not run destructive reset commands:** never use `devicectl device settings reset` or `pm clear` as cleanup.
- **Pre-existing crash buffer entries:** Android's `logcat -b crash` can contain older crashes from unrelated apps or earlier sessions; check timestamps and process/package names (`net.wizardfactory.todayweather`) before attributing a crash to this run.
- **Privacy in PR summaries:** never copy raw `systemCrashLogs`, `dumpsys`, push tokens, personal city names, UDIDs, or ADB serials into PR comments or tracked files.
