---
name: verify-mobile-device
description: Run repeatable physical-device smoke verification (Tier A PR/Debug or Tier B Release Candidate) on authorized native Android and iOS TodayWeather phones using adb and xcrun devicectl. Use only when the operator authorizes a physical-device smoke check; do not use for emulator-only profiling, unit tests, or simulator CI.
---

# Verify TodayWeather on physical mobile devices

Execute repeatable physical-device smoke checks for native Android (`android/`) and iOS (`ios/`) builds against the canonical contract in [mobile-device-smoke.md](../../../docs/operations/mobile-device-smoke.md).

Use [features/README.md](features/README.md) to pick the scenario recipes for the candidate under test. Keep implementation tests in `tdd` and emulator profiling in the existing Android profiling skills. For future drift audits against the app or CLI tools, follow `maintain-verification-skill`.

## 1. Preflight and authorization

Stop before touching any phone if any condition below is unmet:

1. Confirm explicit operator authorization for a physical-device run and identify the tier: **Tier A** (PR / Debug smoke) or **Tier B** (Release-candidate signed upgrade).
2. Read the operator's local exclusion list (`~/.agents/device-testing.md` when present). Record excluded UDIDs/serials/names in memory and never pass them to any command.
3. Create a scoped local evidence directory under ignored `reports/`:
   ```sh
   OUT="reports/mobile-smoke/$(date +%Y-%m-%d)-<scope>"
   mkdir -p "$OUT/android" "$OUT/ios"
   ```
4. Never run destructive device commands (`adb uninstall`, `adb shell pm clear`, `adb install -d`, `xcrun devicectl device uninstall app`, `xcrun devicectl device settings reset`) without explicit per-action operator approval.
5. Never click any real or test ad during verification.
6. **Non-push Tier A safety (before `SMK-01` first launch):** `POST /push-list` can run on startup (`TodayWeatherApp.onStart` / `AppStartup`) and unit changes (`PushRegistration.kt` / `PushRegistration.swift`) whenever **both** stored push registration records (active or inactive) and a stored push token exist — even if live Firebase token lookup returns `null` (omitting Firebase config alone is insufficient when stored records/token already exist). Conversely, even on a clean fresh install with empty storage, if Firebase/APNs token retrieval is active against the production server URL, startup (`TodayWeatherApp.kt` → `Push.kt` / `PushRegistration.kt`) can acquire a first push token and send `PUT /push` (`oldToken: null`) to production (which `routePushNotification.js` logs before returning `403`). Therefore, before launching a non-push Tier A run, confirm either (a) production push writes are blocked / routed to an isolated non-production push backend, **or** (b) the device holds **no stored push registration records (active or inactive), no stored/pending push token, and new push-token acquisition/delivery is disabled** during startup and the run (e.g., build omits Firebase messaging / APNs token registration). If neither (a) nor (b) is guaranteed, block/isolate production push writes before first launch or record the affected checks as `BLOCKED` / `NOT_RUN`.

## 2. Doctor (read-only baseline)

Separate device discovery from device-targeted commands so no command ever targets an unverified or excluded device. Verify every collection command's exit status (`BLOCKED` on failure; never mask failures with `|| true` or a pipe).

### Step 2a: Discover devices and pin explicit identifiers

Select the platform scope first (Android only, iOS only, or both) and run **only** the discovery block(s) for the platform(s) in scope so a single-platform run is never blocked by the other platform's CLI being absent.

- **Android discovery (run only when Android is in scope):**
  ```sh
  if ! adb devices -l > "$OUT/android/devices.txt"; then
    echo "BLOCKED: adb devices failed" >&2; exit 1
  fi
  ```
- **iOS discovery (run only when iOS is in scope):**
  ```sh
  if ! xcrun devicectl list devices > "$OUT/ios/devices.txt"; then
    echo "BLOCKED: devicectl list devices failed" >&2; exit 1
  fi
  ```

Filter out every device listed in `~/.agents/device-testing.md` (when present), confirm the operator authorized the target phone(s), and export explicit identifiers for **only** the platform(s) in scope:

```sh
export ANDROID_SERIAL="<authorized-android-serial>"   # omit if Android is not in scope
export IOS_UDID="<authorized-ios-udid>"               # omit if iOS is not in scope
```

### Tier B pre-upgrade gate (Release Candidate only — run BEFORE installing the candidate)

For **Tier B**, execute steps 1–3 below **while the previous store release is still installed** on the authorized phone (for **Tier A**, skip directly to Step 2b / 2c with the Debug candidate already installed). Full Tier B chronological sequence: (1) pre-upgrade baseline capture → (2) candidate provenance & upgrade install → (3) post-install Doctor (Steps 2b/2c) → (4) initial post-upgrade state comparison (`SMK-02` step 1, **before** mutating places/units/settings) → (5) remaining smoke checks → (6) post-reboot state comparison (`SMK-09`).

1. **Record pre-upgrade store baseline:** record the currently installed store version/build and complete user state (exact saved places, selected place, units, settings, alarms, analytics choice) in `$OUT/<platform>/baseline-before-upgrade.txt`. Never mark Tier B upgrade preservation `PASS` if this pre-upgrade record is missing.
2. **Verify candidate provenance before install:**
   - Android: run `android/tools/release/check-apk.sh` on the signed release APK and its R8 `mapping.txt`, and confirm the candidate build passed Gradle `checkReleaseAds` (banner + App Open production ad units; [Android release runbook](../../../docs/operations/android-release.md#4-build-and-sign)).
   - iOS: verify the signed archive (`ios/tools/ads/check_release.py`, `codesign`, `Info.plist`, dSYM upload) and confirm the exact TestFlight build identity ([iOS App Store release](../../../ios/README.md#app-store-release-in-19)).
3. **Install upgrade over the store release:**
   - Android: `adb -s "$ANDROID_SERIAL" install -r <signed-candidate.apk>`.
   - iOS: install the exact TestFlight build over the App Store installation.

### Step 2b: Android post-install doctor (requires `ANDROID_SERIAL`; omit if Android is out of scope)

```sh
test -n "${ANDROID_SERIAL:?set ANDROID_SERIAL to an authorized device}"
if ! adb -s "$ANDROID_SERIAL" shell getprop ro.build.version.release > "$OUT/android/os-version.txt"; then
  echo "BLOCKED: failed to read Android OS version" >&2; exit 1
fi
if ! adb -s "$ANDROID_SERIAL" shell dumpsys package net.wizardfactory.todayweather > "$OUT/android/package-dump.txt"; then
  echo "BLOCKED: failed to dump Android package metadata" >&2; exit 1
fi
if ! grep -E "versionCode|versionName|flags=|lastUpdateTime" "$OUT/android/package-dump.txt" > "$OUT/android/doctor-all.txt"; then
  echo "BLOCKED: TodayWeather package metadata not found on device" >&2; exit 1
fi
head -n 10 "$OUT/android/doctor-all.txt" > "$OUT/android/doctor.txt"
if ! adb -s "$ANDROID_SERIAL" shell settings get system font_scale > "$OUT/android/font-scale-before.txt"; then
  echo "BLOCKED: failed to read Android font_scale baseline" >&2; exit 1
fi
if ! adb -s "$ANDROID_SERIAL" shell wm size > "$OUT/android/wm-size.txt"; then
  echo "BLOCKED: failed to read Android display size" >&2; exit 1
fi
if ! RAW_TS="$(adb -s "$ANDROID_SERIAL" shell 'date "+%m-%d %H:%M:%S.000"')"; then
  echo "BLOCKED: failed to read Android device clock" >&2; exit 1
fi
printf '%s\n' "$RAW_TS" | tr -d '\r' > "$OUT/android/run-start-time.txt"
```

Confirm:
- `ANDROID_SERIAL` is not an excluded device and is online (`device`).
- `versionName` and `versionCode` match the candidate; `DEBUGGABLE` is present for Tier A and absent for Tier B.
- **Private build inputs (`SMK-01`, names and boolean/pass outcomes only — NEVER print values):** verify **non-empty** presence in the built APK or candidate build record and write only key names and boolean/pass results to `$OUT/android/build-inputs.txt`: `TW_SERVER_URL`, `TW_WEATHER_PHOTOS_URL`, `TW_MAIL_TO`, `TW_PLACES_API_KEY_ANDROID`, `google-services.json` (when push/Firebase is in scope), plus ad units — `RELEASE_ADS=false` Google test units for Tier A, or for Tier B **both** `check-apk.sh` (manifest production AdMob app ID + Firebase `google_app_id`) **and** candidate build `checkReleaseAds` (or APK inspection) confirming non-sample production banner (`TW_ADMOB_BANNER_ANDROID`) and App Open (`TW_ADMOB_APP_OPEN_ANDROID`) units. Stop (`BLOCKED`) if any input required by the tier/scenarios in scope is missing or empty.
- `$OUT/android/font-scale-before.txt` contains either `null` or a valid decimal number (`^[0-9]+(\.[0-9]+)?$`).
- `$OUT/android/run-start-time.txt` holds the device-clock timestamp (`MM-DD HH:MM:SS.000`) used by `logcat -T` in `SMK-09`.

### Step 2c: iOS post-install doctor (requires `IOS_UDID`; omit if iOS is out of scope)

```sh
test -n "${IOS_UDID:?set IOS_UDID to an authorized device}"
if ! xcrun devicectl device info lockState --device "$IOS_UDID" > "$OUT/ios/lock-state.txt"; then
  echo "BLOCKED: failed to read iOS lockState" >&2; exit 1
fi
if ! xcrun devicectl device info apps --device "$IOS_UDID" --bundle-id net.wizardfactory.todayweather > "$OUT/ios/doctor.txt"; then
  echo "BLOCKED: failed to query TodayWeather on iOS device" >&2; exit 1
fi
if ! xcrun devicectl device info files --device "$IOS_UDID" --domain-type systemCrashLogs > "$OUT/ios/crash-files-before.txt"; then
  echo "BLOCKED: failed to list iOS baseline systemCrashLogs" >&2; exit 1
fi
```

Confirm:
- `IOS_UDID` is not an excluded device and state is `connected`.
- `TodayWeather` (`net.wizardfactory.todayweather`) shows the expected candidate `Version` and `Bundle Version` (and matches the verified TestFlight build on Tier B).
- **Private build inputs (`SMK-01`, names and boolean/pass outcomes only — NEVER print values):** verify **non-empty** presence in the built `.app` `Info.plist` or candidate build record and write only key names and boolean/pass results to `$OUT/ios/build-inputs.txt`: `TWServerURL`, `TWWeatherPhotosURL`, `TWMailTo`, `TWPlacesAPIKey` (`TW_PLACES_API_KEY_IOS`), `GoogleService-Info.plist` (when push/Firebase is in scope), plus ad units — `[config=Debug]` Google test units for Tier A, or `ios/tools/ads/check_release.py` verified production AdMob app ID, banner unit, and App Open unit for Tier B. Stop (`BLOCKED`) if any input required by the tier/scenarios in scope is missing or empty.
- If `passcodeRequired: true` or screen is locked, ask the operator to unlock the phone before launch/capture.

## 3. Drive scenarios

Follow the feature map in [features/README.md](features/README.md) across `SMK-01`–`SMK-09` (plus `OPT-01`/`OPT-02` when in scope):

- [startup-and-places.md](features/startup-and-places.md): `SMK-01`, `SMK-02` (`S01`, `S02`)
- [weather-and-air.md](features/weather-and-air.md): `SMK-03` (`S03`, `S04`, `S05`)
- [navigation-and-ads.md](features/navigation-and-ads.md): `SMK-04`, `SMK-05` (bottom bar, locale/font scale, 2.2.0 ads & non-overlap)
- [settings-and-locales.md](features/settings-and-locales.md): `SMK-06`, `SMK-07` (`S06`–`S08`, `S10`–`S12`)
- [widget-and-lifecycle.md](features/widget-and-lifecycle.md): `SMK-08`, `SMK-09` (`S09`, widgets, crash logs, restoration, hygiene)

Execution boundary rules:
- **Android:** Drive via `adb -s "$ANDROID_SERIAL"` (`am start`, `screencap`, `input tap/swipe/keyevent`, `settings`, `logcat`). Always visually inspect captured PNGs; do not treat exit code `0` as proof of rendered UI. If `uiautomator dump` fails or hangs on OEM firmware (e.g., Samsung), use `screencap`-measured coordinates directly.
- **iOS:** Run CLI steps via `xcrun devicectl --device "$IOS_UDID"` (launch, screenshot capture, process inspection, system crash log diff). Interactive in-app UI journeys (taps, scrolls, Dynamic Type/locale changes, widget taps, permission prompts) are **guided manual** steps; when not executed by the operator, record `MANUAL_REQUIRED` rather than `PASS`.

## 4. Evidence

Write `$OUT/summary.md` recording:
- Date, tier (`Tier A` / `Tier B`), candidate commit/PR, and sanitized device class + OS version (no personal device names, UDIDs, or serials).
- Every scenario (`SMK-01`–`SMK-09` and any `OPT`) with: status (`PASS` | `FAIL` | `MANUAL_REQUIRED` | `NOT_RUN` | `BLOCKED` | `N/A`), mode (`CLI` | `Guided manual`), observed result, and relative artifact filename inside `$OUT/`.
- Never commit `$OUT/` or any raw capture/log to Git. Post only the sanitized summary in PR or release notes.

## 5. Cleanup and restoration

Run cleanup even if an earlier scenario failed:

1. **Restore temporary test changes first (both tiers):**
   - Android: restore `font_scale` using the exact baseline in `$OUT/android/font-scale-before.txt` (`settings delete system font_scale` if `null`, `settings put system font_scale <val>` if numeric) and verify `AFTER_SCALE == ORIG_SCALE`; undo any temporary theme, unit, locale, temporary place, or temporary alarm changes, and return the selected place to the baseline selected place.
   - iOS: remind the operator to restore any manually changed Dynamic Type, locale, theme, units, temporary places/alarms, and baseline selected place.
2. **Collect pre-reboot crash/ANR evidence (both tiers; `SMOKE_PHASE=pre-reboot`):**
   - Android: collect crash (`-b crash -T "$RUN_START_TS"`) and ANR (`-b events -T "$RUN_START_TS"`) logs into `*-pre-reboot.txt` checking every exit code (`BLOCKED` on failure, never `PASS`).
   - iOS: collect post-run `systemCrashLogs` into `*-pre-reboot.txt` checking exit status (`BLOCKED` on failure) and compare normalized `TodayWeather-*.ips` / `WeatherWidget-*.ips` filename sets against `$OUT/ios/crash-files-before.txt`.
3. **Tier B post-reboot verification (Release Candidate only — after steps 1–2; `SMOKE_PHASE=post-reboot`):**
   - Reboot the phone on **both** Android and iOS, record a fresh post-reboot Android device-clock timestamp (`$OUT/android/reboot-start-time.txt`), relaunch TodayWeather cleanly, re-verify preserved state against `$OUT/<platform>/baseline-before-upgrade.txt`, and run the Android crash/ANR check and iOS normalized `systemCrashLogs` check with `SMOKE_PHASE=post-reboot` so post-reboot evidence is saved separately (`*-post-reboot.txt`) without overwriting pre-reboot files.
4. **Workspace and build-export hygiene:** pass every Git checkout used as an individual quoted positional argument (defaults to `"."`, preserving spaces and glob characters), resolve each path to its Git repository root (`git -C "$WT" rev-parse --show-toplevel`), confirm zero leftover private input files (`android/private.properties`, `android/app/google-services.json`, `ios/Private.xcconfig`, `ios/TodayWeather/GoogleService-Info.plist`) under each resolved root (failing explicitly under both `/bin/sh` and `/bin/sh -e` without printing values), and check `git -C "$TOP" status --short` separately. For Android Tier B release builds created outside Git via `export_candidate.py` (`$BUILD`), also set `ANDROID_BUILD_EXPORT="$BUILD"` (single quoted path, or call `check_android_export "$BUILD2"` per additional export) to confirm the two temporary private input copies (`android/private.properties` and `android/app/google-services.json`) were removed from the export without running `git` inside `$BUILD`, and confirm any temporary `$PRIVATE` staging directory was removed.
5. Confirm proof files in `$OUT/` remain intact after cleanup.
