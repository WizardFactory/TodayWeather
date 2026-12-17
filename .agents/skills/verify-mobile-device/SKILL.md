---
name: verify-mobile-device
description: Run repeatable physical-device smoke verification (Tier A PR/Debug or Tier B Release Candidate) on authorized native Android and iOS TodayWeather phones using adb and xcrun devicectl. Use only when the operator authorizes a physical-device smoke check; do not use for emulator-only profiling, unit tests, or simulator CI.
---

# Verify TodayWeather on physical mobile devices

Playbook for running repeatable physical-device smoke checks on native Android (`android/`) and iOS (`ios/`) builds. All policy, tier definitions, push-safety rules, exit codes (`0 PASS`, `1 FAIL`, `2 BLOCKED`), and status vocabulary live in [mobile-device-smoke.md](../../../docs/operations/mobile-device-smoke.md) — do not deviate from it.

All deterministic CLI verification is executed by [scripts/mobile_smoke.py](scripts/mobile_smoke.py) (stdlib Python 3.9+):

```sh
SMOKE=".agents/skills/verify-mobile-device/scripts/mobile_smoke.py"
OUT="reports/mobile-smoke/$(date +%Y-%m-%d)-<scope>"
```

Use [features/README.md](features/README.md) to drive scenarios `SMK-01`–`SMK-09` (and `OPT-01`–`OPT-02` when in scope). Keep unit tests in `tdd`, emulator profiling in the Android profiling skills, and future drift checks in `maintain-verification-skill`.

## 1. Preflight and authorization

Stop before touching any phone unless every precondition holds:

1. Confirm explicit operator authorization for this physical-device run and select the tier: `tier-a-core` (No-Firebase), `tier-a-ads` (`--push-scope ad-only` or `push`), or `tier-b` (Release Candidate).
2. Confirm `~/.agents/device-testing.md` (when present) will be honored automatically by `mobile_smoke.py`; never target excluded devices or bare `IP:port` wireless Android addresses.
3. Never run destructive device commands (`adb uninstall`, `adb shell pm clear`, `adb install -d`, `xcrun devicectl device uninstall app`, `xcrun devicectl device settings reset`) without explicit per-action operator approval.
4. Never click any real or test ad.

## 2. Discover and pin target device(s)

Run discovery for only the platform(s) in scope (`android`, `ios`, or `both`):

```sh
python3 "$SMOKE" discover --platform <android|ios|both> --out "$OUT"
```

`discover` prints a sanitized row table to stdout (without echoing raw personal device serials or UDIDs) and saves the full private inventory under `$OUT/<platform>/devices.*`. Read the authorized non-excluded device identifier(s) from that local ignored inventory and pin explicit variables:

```sh
export ANDROID_SERIAL="<authorized-android-serial>"   # omit if Android is out of scope
export IOS_UDID="<authorized-ios-udid>"               # omit if iOS is out of scope
```

## 3. Install / Tier B pre-upgrade gate

- **Tier A iOS install (creates required `install-receipt.json`):**
  ```sh
  python3 "$SMOKE" install-ios --udid "$IOS_UDID" --app <path/to/TodayWeather.app> --out "$OUT"
  ```
- **Tier A Android install:** install single Debug APK (`adb -s "$ANDROID_SERIAL" install -r <path/to/app-debug.apk>` after operator approval if replacing a differently signed install).
- **Tier B (Release Candidate) chronological sequence (BEFORE installing the candidate):**
  1. Record pre-upgrade store baseline state (version/build, places, selected place, units, settings, alarms, analytics choice, device ID/push registration) in `$OUT/<platform>/baseline-before-upgrade.txt`.
  2. Build & verify candidate per [Android Step 4](../../../docs/operations/android-release.md#4-build-and-sign) (capturing `gradle-release.sh` + `check-apk.sh` without masking failures to `$OUT/release-chain.log` — outside `$OUT/android/` — and removing the 2 private input files from `$BUILD` + `$PRIVATE`, including on failure) or [iOS App Store release](../../../ios/README.md#app-store-release-in-19).
  3. Upgrade over the store install: `adb -s "$ANDROID_SERIAL" install -r <signed.apk>` (Android) or install exact TestFlight build (iOS), then on iOS write the archive provenance receipt:
     ```sh
     python3 "$SMOKE" ios-tier-b-receipt --udid "$IOS_UDID" --archive <path/to/TodayWeather.xcarchive> --candidate-commit <40-hex-sha> --testflight-upload-attested --testflight-install-attested --out "$OUT"
     ```

## 4. Doctor and build-inputs verification (`SMK-01`)

Run **Doctor** (write-once read-only baseline, push-state inspection, and WIP git snapshot):

```sh
# Android (add --push-scope ad-only|push for tier-a-ads; add --private-dir "$PRIVATE" if used)
python3 "$SMOKE" doctor --platform android --tier <tier-a-core|tier-a-ads|tier-b> --serial "$ANDROID_SERIAL" --expect-version <ver> --expect-build <code> --expect-debuggable <true|false> --worktree . --out "$OUT"

# iOS
python3 "$SMOKE" doctor --platform ios --tier <tier-a-core|tier-a-ads|tier-b> --udid "$IOS_UDID" --expect-version <ver> --expect-build <build> --worktree . --out "$OUT"
```

Run **Build-inputs** (verifies compiled live inputs by key/boolean only, Firebase/ad unit policy, and artifact-to-device binding):

```sh
# Android (add --accept-bounded-test-push or --push-isolated for tier-a-ads ad-only; add --release-chain-log for tier-b)
python3 "$SMOKE" build-inputs --platform android --serial "$ANDROID_SERIAL" --apk <path/to/apk> --private-props ~/.config/todayweather/android/private.properties --out "$OUT"

# iOS (add --accept-bounded-test-push or --push-isolated for tier-a-ads ad-only)
python3 "$SMOKE" build-inputs --platform ios --udid "$IOS_UDID" --app <path/to/TodayWeather.app> --install-receipt "$OUT/ios/install-receipt.json" --out "$OUT"
```

## 5. Drive scenarios

On physical iOS, check the installed [WebDriverAgent runner](../../../docs/operations/mobile-device-smoke.md#iphone-xr-control-with-webdriveragent) before asking for manual interaction. On the XR, an idle tunnel or unsupported `devicectl` screenshot alone does not establish that control is unavailable. Preserve all device and push gates. Follow the linked procedure for USB control, evidence and cleanup.

Run quiescent cold launch (`SMK-01`) and visually inspect `$OUT/<platform>/smk-01-launch.png`:

```sh
python3 "$SMOKE" launch --platform android --serial "$ANDROID_SERIAL" --out "$OUT"
python3 "$SMOKE" launch --platform ios --udid "$IOS_UDID" --out "$OUT"
```

Then follow [features/README.md](features/README.md) across `SMK-02`–`SMK-09` (and `OPT-01`–`OPT-02` when applicable):
- [startup-and-places.md](features/startup-and-places.md) (`SMK-01`, `SMK-02`)
- [weather-and-air.md](features/weather-and-air.md) (`SMK-03`)
- [navigation-and-ads.md](features/navigation-and-ads.md) (`SMK-04`, `SMK-05`)
- [settings-and-locales.md](features/settings-and-locales.md) (`SMK-06`, `SMK-07`)
- [widget-and-lifecycle.md](features/widget-and-lifecycle.md) (`SMK-08`, `SMK-09`, `OPT-01`, `OPT-02`)

## 6. Evidence, cleanup, and restoration (`SMK-09`)

Run cleanup even if an earlier scenario failed:

1. Restore any temporary app settings (theme, units, temporary places/alarms, baseline selected place) and verify Android `font_scale`:
   ```sh
   python3 "$SMOKE" font-scale --serial "$ANDROID_SERIAL" --phase smk-09 --restore --out "$OUT"
   ```
2. Collect pre-reboot crash/ANR evidence:
   ```sh
   python3 "$SMOKE" check-crashes --platform android --serial "$ANDROID_SERIAL" --phase pre-reboot --out "$OUT"
   python3 "$SMOKE" check-crashes --platform ios --udid "$IOS_UDID" --phase pre-reboot --out "$OUT"
   ```
3. **Tier B only:** reboot **both** phones, relaunch TodayWeather, re-verify preserved state against `baseline-before-upgrade.txt`, and collect post-reboot crash/ANR evidence (pass `--operator-attested-reboot` on iOS only if `devicectl` omits boot timestamps after you rebooted):
   ```sh
   python3 "$SMOKE" check-crashes --platform android --serial "$ANDROID_SERIAL" --phase post-reboot --out "$OUT"
   python3 "$SMOKE" check-crashes --platform ios --udid "$IOS_UDID" --phase post-reboot --out "$OUT"
   ```
4. Verify workspace and build-export hygiene (add `--require-clean-git --export "$BUILD" --private-dir "$PRIVATE"` for Tier B):
   ```sh
   python3 "$SMOKE" hygiene --worktree . --out "$OUT"
   ```
5. Write sanitized `$OUT/summary.md` (zero personal device names, UDIDs, serials, or secrets) and keep raw evidence under ignored `reports/`.
