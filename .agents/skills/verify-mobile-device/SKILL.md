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

Verify connected authorized hardware, installed build identity, lock state, and initial device settings before driving anything.

### Android doctor

```sh
adb devices -l | tee "$OUT/android/devices.txt"
# Pick one authorized serial -> export ANDROID_SERIAL=<serial>
adb -s "$ANDROID_SERIAL" shell getprop ro.build.version.release
adb -s "$ANDROID_SERIAL" shell dumpsys package net.wizardfactory.todayweather \
  | grep -E "versionCode|versionName|flags=|lastUpdateTime" | head -n 10 \
  | tee "$OUT/android/doctor.txt"
adb -s "$ANDROID_SERIAL" shell settings get system font_scale \
  | tee "$OUT/android/font-scale-before.txt"
adb -s "$ANDROID_SERIAL" shell wm size | tee "$OUT/android/wm-size.txt"
```

Confirm:
- `ANDROID_SERIAL` is not an excluded device and is online (`device`).
- `versionName` and `versionCode` match the candidate; `DEBUGGABLE` is present for Tier A and absent for Tier B.

### iOS doctor

```sh
xcrun devicectl list devices | tee "$OUT/ios/devices.txt"
# Pick one authorized physical UDID (filter out excluded devices) -> export IOS_UDID=<udid>
xcrun devicectl device info lockState --device "$IOS_UDID" | tee "$OUT/ios/lock-state.txt"
xcrun devicectl device info apps --device "$IOS_UDID" --bundle-id net.wizardfactory.todayweather \
  | tee "$OUT/ios/doctor.txt"
xcrun devicectl device info files --device "$IOS_UDID" --domain-type systemCrashLogs \
  | tee "$OUT/ios/crash-files-before.txt"
```

Confirm:
- `IOS_UDID` is not an excluded device and state is `connected`.
- `TodayWeather` (`net.wizardfactory.todayweather`) shows the expected `Version` and `Bundle Version`.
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

1. **Android restore:** restore `font_scale` to the value recorded in `$OUT/android/font-scale-before.txt`, undo any temporary theme/unit/locale/place changes, and capture final crash logcat (`adb -s "$ANDROID_SERIAL" logcat -d -b crash > "$OUT/android/crash-logcat.txt"`).
2. **iOS restore:** verify no new `TodayWeather` crash logs appeared (`systemCrashLogs` diff against `$OUT/ios/crash-files-before.txt`); remind the operator to restore any manually changed Dynamic Type, locale, theme, units, or temporary alarms/places.
3. **Workspace hygiene:** confirm zero temporary private input files (`android/private.properties`, `android/app/google-services.json`, `ios/Private.xcconfig`, `ios/TodayWeather/GoogleService-Info.plist`) exist in any checkout and `git status --short` is clean.
4. Confirm proof files in `$OUT/` remain intact after cleanup.
