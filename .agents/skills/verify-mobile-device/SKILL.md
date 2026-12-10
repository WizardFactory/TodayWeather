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
   - Android: run `android/tools/release/check-apk.sh` on the signed release APK and its R8 `mapping.txt` ([Android release runbook](../../../docs/operations/android-release.md#4-build-and-sign)).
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

1. **Android restore:** restore `font_scale` using the exact baseline in `$OUT/android/font-scale-before.txt` (`settings delete system font_scale` if `null`, `settings put system font_scale <val>` if numeric) and re-read it with `settings get`; undo any temporary theme/unit/locale/place changes; collect crash (`-b crash`) and ANR (`-b events`) logs while checking command exit codes (any collection failure is `BLOCKED`, never `PASS`).
2. **iOS restore:** collect post-run `systemCrashLogs` checking exit status (`BLOCKED` on failure) and diff cleanly against `$OUT/ios/crash-files-before.txt`; on Tier B, confirm state preservation after rebooting the phone too; remind the operator to restore any manually changed Dynamic Type, locale, theme, units, or temporary alarms/places.
3. **Workspace hygiene:** confirm zero temporary private input files (`android/private.properties`, `android/app/google-services.json`, `ios/Private.xcconfig`, `ios/TodayWeather/GoogleService-Info.plist`) exist in any checkout and `git status --short` is clean.
4. Confirm proof files in `$OUT/` remain intact after cleanup.
